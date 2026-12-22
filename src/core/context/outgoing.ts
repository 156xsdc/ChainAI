/**
 * 发送上下文统一流水线（首次发送 / 重新生成 / 发送前预检 三处共用）
 *
 * 之前三处各写一套：
 * - sendMessage：collect → 截取 → 压缩 → 引用注入
 * - 预检：collect → 截取（不压缩）→ 估算  ← 与真实发送不一致，会误判超限
 * - regenerate：collect → 全量发出     ← 完全绕过继承/压缩
 *
 * 现在统一走 prepareOutgoing：策略解析 → 收集路径 → plan（可估算）→
 * materialize（调 AI 摘要）→ 引用注入，只保留一个语义。
 */
import {
  materializeContext,
  planContext,
  type ContextMessage,
  type ContextPlan,
} from "./builder";
import {
  loadCompressionSettings,
  resolveInheritPolicy,
  type CompressionSettings,
  type InheritPolicy,
  type PolicyDeps,
} from "./policy";
import { estimateMessagesTokens } from "./tokenEstimate";
import { mergeDocContexts, type DocContextBlock } from "../documents/context";
import { estimateImageTokens } from "../ai/multimodal";
import type { ChatImage } from "../ai/types";

export interface QuoteRef {
  nodeId: string;
  text: string;
}

export interface PrepareInput {
  /** 目标节点；预检时传当前（父）节点，nodeId 为 null 表示还没有任何上下文 */
  nodeId: string | null;
  /** 追加一条尚未落库的用户消息（发送前预检用） */
  appendUserMessage?: string;
  /** 重新生成：去掉末尾的 assistant（旧回答），只保留问题 */
  dropTrailingAssistant?: boolean;
  /** 引用：带出处节点（可还原被引用节点的问答） */
  quote?: QuoteRef | null;
  /** 引用：只有文本（重新生成时库里只存了引用文本） */
  quoteText?: string;
  /** 压缩设置；不传则读库 */
  compression?: CompressionSettings;
  /** AI 摘要函数；estimateOnly 时不调用 */
  compressFn?: (group: ContextMessage[]) => Promise<string>;
  /** 附带资料（已按选页生成好的注入块） */
  documents?: DocContextBlock[];
  /** 随当前提问一起发送的图片（多模态） */
  images?: ChatImage[];
  /** 只估算不调 AI（预检） */
  estimateOnly?: boolean;
}

export interface PrepareResult {
  /** 最终发给模型的消息（estimateOnly 时为空数组） */
  messages: ContextMessage[];
  plan: ContextPlan;
  policy: InheritPolicy;
  isMerge: boolean;
  /** 本次发送的 token 估算（estimateOnly 时是压缩后的预算推算） */
  estimatedTokens: number;
  /** 压缩掉的比例（0~1，用于提示） */
  compressionRatio: number;
}

/** 引用标记（模型能明确看到"被引用范围"） */
const QUOTE_START = "⟦引用开始⟧";
const QUOTE_END = "⟦引用结束⟧";

/**
 * 归一化成「渲染后的样子」，用于匹配用户选中的文本
 *
 * 关键：用户拖选的是**渲染后的纯文本**（`**加粗**` 显示为 `加粗`、`- 列表` 没有 `-`、
 * 行内代码没有反引号、链接没有 URL），而节点里存的是**原始 Markdown**。
 * 直接用 indexOf 匹配经常失败 → 位置算不出来、就地标记失败。
 */
export function normalizeForMatch(text: string): string {
  if (!text) return "";
  return (
    text
      // 代码围栏：保留内容（模型和用户看到的都是代码本身）
      .replace(/```[\w-]*\n?([\s\S]*?)```/g, "$1")
      // 行内代码
      .replace(/`([^`]*)`/g, "$1")
      // 图片 / 链接：保留文字
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      // 加粗 / 斜体 / 删除线
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "$1")
      .replace(/(?<!_)_([^_\n]+)_(?!_)/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      // 行首符号：标题、引用、列表、有序列表
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/^\s{0,3}>\s?/gm, "")
      .replace(/^\s{0,3}[-*+]\s+/gm, "")
      .replace(/^\s{0,3}\d+[.)]\s+/gm, "")
      // 表格分隔线
      .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, "")
      // 空白归一
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** 按空行把回答切成段落，同时记录每段在原文里的偏移 */
function splitParagraphs(fullText: string): Array<{
  raw: string;
  start: number;
}> {
  const out: Array<{ raw: string; start: number }> = [];
  const re = /[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fullText)) !== null) {
    out.push({ raw: m[0], start: m.index });
  }
  return out.length > 0 ? out : [{ raw: fullText, start: 0 }];
}

export interface QuoteLocation {
  /** 段落序号（1-based） */
  index: number;
  total: number;
  /** 该段在原文中的大致位置（0~100） */
  percent: number;
  /** 命中方式：exact = 原文精确包含；paragraph = 段落级（Markdown 归一后命中） */
  mode: "exact" | "paragraph";
  /** 需要就地标记的原文片段（exact 时是选中文本；paragraph 时是整段） */
  target: string;
}

/**
 * 在回答里定位被引用的片段。
 * 先试原文精确匹配；失败则按「归一化后的段落」匹配（解决 Markdown 渲染差异）。
 */
export function locateQuote(
  fullText: string,
  snippet: string
): QuoteLocation | null {
  if (!fullText || !snippet) return null;
  const total = splitParagraphs(fullText).length;

  // 1) 原文精确包含：最精确
  const at = fullText.indexOf(snippet);
  if (at >= 0) {
    const paragraphs = splitParagraphs(fullText);
    let index = paragraphs.length;
    for (let i = 0; i < paragraphs.length; i++) {
      const start = paragraphs[i].start;
      const end = start + paragraphs[i].raw.length;
      if (at >= start && at <= end) {
        index = i + 1;
        break;
      }
    }
    return {
      index,
      total,
      percent: Math.round((at / Math.max(1, fullText.length)) * 100),
      mode: "exact",
      target: snippet,
    };
  }

  // 2) 归一化后按段落匹配（选中文本来自渲染结果，不含 Markdown 符号）
  const normSnippet = normalizeForMatch(snippet);
  if (!normSnippet) return null;
  const paragraphs = splitParagraphs(fullText);

  // 选区可能跨段：先整段找，再逐级用更短的"前缀"去匹配段落开头
  const probes: string[] = [];
  for (const len of [normSnippet.length, 24, 12, 6]) {
    const probe = normSnippet.slice(0, Math.min(len, normSnippet.length));
    if (probe.length >= 4 && !probes.includes(probe)) probes.push(probe);
  }

  for (const probe of probes) {
    for (let i = 0; i < paragraphs.length; i++) {
      const normPara = normalizeForMatch(paragraphs[i].raw);
      if (!normPara) continue;
      if (normPara.includes(probe)) {
        return {
          index: i + 1,
          total,
          percent: Math.round(
            (paragraphs[i].start / Math.max(1, fullText.length)) * 100
          ),
          mode: "paragraph",
          target: paragraphs[i].raw,
        };
      }
    }
  }
  return null;
}

/** 位置描述（兼容旧调用）：第几段 / 共几段 / 百分比 */
export function describeQuotePosition(
  fullText: string,
  snippet: string
): { index: number; total: number; percent: number } | null {
  const loc = locateQuote(fullText, snippet);
  return loc
    ? { index: loc.index, total: loc.total, percent: loc.percent }
    : null;
}

/**
 * 引用注入：**在原文里就地标记**被引用的片段，不再把整段问答搬到对话末尾。
 *
 * 之前的做法是把被引用节点的「问题 + 回答」重新追加一遍，导致：
 * - 同一段回答在上下文里出现两次（历史一次、末尾一次）
 * - 引用片段脱离原位置，模型无从判断"这段话在原回答的哪里"
 *
 * 现在的做法：
 * 1. 若被引用节点就在当前上下文里 → 在该条 assistant 消息中用
 *    ⟦引用开始⟧…⟦引用结束⟧ 标出片段，并附"第 N/M 段"
 * 2. 若不在上下文（跨分支/旧版本）→ 追加一条带出处与段落位置的引用块
 * 3. 末尾只补一句"请针对被标记的内容回答"，不再重复问答
 */
export function applyQuote(
  messages: ContextMessage[],
  question: string,
  quoteText: string,
  quoteNode: { question?: string; answer?: string } | null,
  quoteNodeId?: string | null
): ContextMessage[] {
  if (!quoteText) return messages;
  const next = [...messages];

  // 弹掉末尾的当前提问（稍后用带引用的提问替代）
  while (next.length > 0 && next[next.length - 1].role === "user") next.pop();

  // 1) 优先按 nodeId 找到被引用的那条回答
  let targetIndex = -1;
  if (quoteNodeId) {
    for (let i = next.length - 1; i >= 0; i--) {
      if (
        next[i].role === "assistant" &&
        next[i].sourceNodeId === quoteNodeId
      ) {
        targetIndex = i;
        break;
      }
    }
  }
  // 2) 退而求其次：按文本内容匹配（重新生成、或历史版本切换后 nodeId 对不上）
  if (targetIndex < 0) {
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i].role === "assistant" && next[i].content.includes(quoteText)) {
        targetIndex = i;
        break;
      }
    }
  }

  if (targetIndex >= 0) {
    const target = next[targetIndex];
    const loc = locateQuote(target.content, quoteText);

    if (loc) {
      // exact：把选中文本原样包起来；paragraph：整段包起来（Markdown 渲染差异导致无法精确匹配时）
      next[targetIndex] = {
        ...target,
        content: target.content.replace(
          loc.target,
          `${QUOTE_START}${loc.target}${QUOTE_END}`
        ),
      };
      const where = `第 ${loc.index}/${loc.total} 段，约在原文 ${loc.percent}% 处`;
      next.push({
        role: "user",
        content:
          `上文我用 ⟦引用开始⟧ ⟦引用结束⟧ 标出了引用范围（${where}）。` +
          `请结合该处上下文回答：${question}`,
      });
      return next;
    }

    // 回答在上下文里，但片段定位不到（可能被压缩摘要覆盖）：
    // 原样贴出片段，避免"引用了却没带上内容"
    next.push({
      role: "user",
      content:
        `【引用片段】（来自上文回答）\n${QUOTE_START}${quoteText}${QUOTE_END}\n\n` +
        `请结合上文回答：${question}`,
    });
    return next;
  }

  // 3) 引用来源不在当前上下文（跨分支 / 历史版本）：
  //    先补上出处问答（此时上下文里没有，不算重复），再标出片段位置
  const sourceAnswer = quoteNode?.answer ?? "";
  const loc = locateQuote(sourceAnswer, quoteText);
  const where = loc
    ? `第 ${loc.index}/${loc.total} 段，约在原文 ${loc.percent}% 处`
    : "出处见下";
  if (quoteNode?.question) {
    next.push({
      role: "user",
      content: `【引用出处·更早的提问】${quoteNode.question}`,
    });
  }
  if (sourceAnswer) {
    next.push({ role: "assistant", content: sourceAnswer });
  }
  next.push({
    role: "user",
    content:
      `【引用位置】${where}\n${QUOTE_START}${quoteText}${QUOTE_END}\n\n` +
      `请结合以上引用及其出处上下文回答：${question}`,
  });
  return next;
}

export async function prepareOutgoing(
  deps: PolicyDeps,
  input: PrepareInput
): Promise<PrepareResult> {
  const { repos, treeService } = deps;
  const compression =
    input.compression ?? (await loadCompressionSettings(repos));
  const policy = await resolveInheritPolicy(deps, input.nodeId);

  // 合并节点（多父）：每条父链各自截取，不能全局二次截断
  const parentLinks = input.nodeId
    ? await repos.nodes.getParentsWithEdge(input.nodeId)
    : [];
  const isMerge = parentLinks.length > 1;

  let full: ContextMessage[] = [];
  if (policy.mode !== "none" && input.nodeId) {
    const path = isMerge
      ? await treeService.getMergeContextPath(
          input.nodeId,
          Math.max(1, policy.count)
        )
      : await treeService.getContextPath(input.nodeId);
    full = path.map((m) => ({
      role: m.role,
      content: m.content,
      sourceNodeId: m.nodeId,
    }));
  }

  if (input.dropTrailingAssistant) {
    while (full.length > 0 && full[full.length - 1].role === "assistant") {
      full.pop();
    }
  }
  if (input.appendUserMessage) {
    full.push({ role: "user", content: input.appendUserMessage });
  }

  const plan = planContext(full, {
    inheritMode: policy.mode,
    inheritCount: policy.count,
    // 合并节点已按父链截好，plan 里不再全局截断
    perChain: isMerge,
    compress: compression.enabled,
    recentKeep: compression.recentKeep,
  });

  // 当前问题：优先用刚输入的那条 → 路径里最后一条用户消息 → 节点自身的问题
  // （不继承模式下路径为空，必须回落到节点自己的问题，否则上下文会一条不剩）
  const lastUser = [...full].reverse().find((m) => m.role === "user");
  let question = input.appendUserMessage ?? lastUser?.content ?? "";
  if (!question && input.nodeId) {
    const selfNode = await repos.nodes.getNode(input.nodeId);
    question = selfNode?.question ?? "";
  }

  const quoteNode = input.quote
    ? await repos.nodes.getNode(input.quote.nodeId)
    : null;
  const quoteText = input.quote?.text ?? input.quoteText ?? "";

  /** 不继承/上下文为空时的兜底消息 */
  const fallback: ContextMessage[] =
    plan.recentCount === 0 && plan.groups.length === 0 && question
      ? [{ role: "user", content: question }]
      : [];

  const compressionRatio =
    plan.rawTokens > 0 && !input.estimateOnly
      ? Math.max(0, 1 - plan.estimatedTokens / plan.rawTokens)
      : 0;

  // 预检：只用 plan 的预算推算，不花 AI 调用
  if (input.estimateOnly) {
    // 附带资料也计入估算（它同样会占用上下文）
    const docTokens =
      input.documents && input.documents.length > 0
        ? mergeDocContexts(input.documents).tokens
        : 0;
    const imageTokens = input.images ? estimateImageTokens(input.images) : 0;
    const baseTokens =
      plan.estimatedTokens +
      estimateMessagesTokens(fallback) +
      docTokens +
      imageTokens;
    // 引用：命中上下文时只是就地加标记（几乎不增加 token）；
    // 未命中才会补出处问答，这里按"最坏情况"估算
    const quoteExtra: ContextMessage[] = [];
    if (quoteText) {
      const inContext = plan.recent.some(
        (m) => m.role === "assistant" && m.content.includes(quoteText)
      );
      if (!inContext) {
        if (quoteNode?.question) {
          quoteExtra.push({ role: "user", content: quoteNode.question });
        }
        if (quoteNode?.answer) {
          quoteExtra.push({ role: "assistant", content: quoteNode.answer });
        }
      }
      quoteExtra.push({ role: "user", content: `${quoteText}${question}` });
    }
    return {
      messages: [],
      plan,
      policy,
      isMerge,
      estimatedTokens: baseTokens + estimateMessagesTokens(quoteExtra),
      compressionRatio,
    };
  }

  // 真实发送：生成摘要（受预算约束）+ 引用注入 + 兜底
  let messages = await materializeContext(plan, {
    compressFn: input.compressFn,
  });
  // 附带资料：作为一条 system 消息放在最前面
  if (input.documents && input.documents.length > 0) {
    const merged = mergeDocContexts(input.documents);
    if (merged.text) {
      messages = [{ role: "system", content: merged.text }, ...messages];
    }
  }
  messages = applyQuote(
    messages,
    question,
    quoteText,
    quoteNode,
    input.quote?.nodeId ?? null
  );
  // 图片挂在最后一条 user 消息（= 当前提问）上；历史轮次不重复发送
  if (input.images && input.images.length > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        messages[i] = { ...messages[i], images: input.images };
        break;
      }
    }
  }
  // 首条非 system 消息必须是 user：按条数截断（或合并上下文里的最近原文）可能正好
  // 从某条「回答」开始，Anthropic 会直接 400（first message must use the "user" role）。
  // 丢掉开头没有问题的回答 —— 它本来也缺少上下文。
  while (messages.length > 0 && messages[0].role === "assistant") {
    messages.shift();
  }
  // 丢弃后可能一条不剩（例如 count=1 且原文最后一条是回答）：
  // 这时必须补回当前问题，否则会发出空消息列表（API 直接报错）
  if (messages.length === 0 && question) {
    messages.push({ role: "user", content: question });
  }

  return {
    messages,
    plan,
    policy,
    isMerge,
    estimatedTokens: estimateMessagesTokens(messages),
    compressionRatio,
  };
}
