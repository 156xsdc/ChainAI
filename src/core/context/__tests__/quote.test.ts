import { describe, it, expect } from "vitest";
import {
  applyQuote,
  describeQuotePosition,
  locateQuote,
  normalizeForMatch,
} from "../outgoing";
import type { ContextMessage } from "../builder";

const ANSWER = `第一段：介绍背景与研究动机。

第二段：方法部分，用到微囊藻毒素的提取与 HPLC 检测。

第三段：结果与讨论。`;

const messages = (): ContextMessage[] => [
  { role: "user", content: "第一篇问题" },
  { role: "assistant", content: "第一篇回答" },
  { role: "user", content: "讲讲方法", sourceNodeId: "n1" },
  { role: "assistant", content: ANSWER, sourceNodeId: "n1" },
  { role: "user", content: "那结果呢" },
];

describe("describeQuotePosition", () => {
  it("计算段落序号与百分比位置", () => {
    const pos = describeQuotePosition(ANSWER, "HPLC");
    expect(pos?.index).toBe(2);
    expect(pos?.total).toBe(3);
    expect(pos!.percent).toBeGreaterThan(20);
  });

  it("找不到片段返回 null", () => {
    expect(describeQuotePosition(ANSWER, "不存在的句子")).toBeNull();
  });
});

describe("applyQuote（就地标记）", () => {
  it("被引用回答在上下文中：就地加标记，不再重复追加问答", () => {
    const snippet = "用到微囊藻毒素的提取与 HPLC 检测";
    const out = applyQuote(
      messages(),
      "这段用的什么方法？",
      snippet,
      { question: "讲讲方法", answer: ANSWER },
      "n1"
    );

    // 末尾只剩一条带引用的提问，没有重复的问答对
    const tail = out[out.length - 1];
    expect(tail.role).toBe("user");
    expect(tail.content).toContain("⟦引用开始⟧");
    expect(tail.content).toContain("第 2/3 段");

    // 原文被就地标记，且整段回答只出现一次
    const answerMsgs = out.filter(
      (m) => m.role === "assistant" && m.content.includes("微囊藻毒素")
    );
    expect(answerMsgs).toHaveLength(1);
    expect(answerMsgs[0].content).toContain(
      "⟦引用开始⟧用到微囊藻毒素的提取与 HPLC 检测⟦引用结束⟧"
    );

    // 不能再额外追加一份「讲讲方法 + 完整回答」
    const dup = out.filter((m) => m.role === "assistant" && m.content === ANSWER);
    expect(dup).toHaveLength(0);
  });

  it("按文本兜底匹配（nodeId 对不上时）", () => {
    const snippet = "第三段：结果与讨论。";
    const out = applyQuote(messages(), "结论是什么？", snippet, null, null);
    const marked = out.find((m) => m.content.includes("⟦引用开始⟧"));
    expect(marked?.role).toBe("assistant");
  });

  it("引用来源不在上下文：补出处并标注位置", () => {
    const snippet = "老回答里的一句话。";
    const oldAnswer = "老回答开头。\n\n老回答里的一句话。";
    const out = applyQuote(
      [
        { role: "user", content: "现在的问题" },
        { role: "assistant", content: "现在的回答" },
      ],
      "展开说说",
      snippet,
      { question: "老问题", answer: oldAnswer },
      "old-node"
    );

    expect(out.some((m) => m.content.includes("【引用出处·更早的提问】老问题"))).toBe(true);
    expect(out.some((m) => m.role === "assistant" && m.content === oldAnswer)).toBe(true);
    const tail = out[out.length - 1];
    expect(tail.content).toContain("【引用位置】第 2/2 段");
    expect(tail.content).toContain("⟦引用开始⟧老回答里的一句话。⟦引用结束⟧");
  });

  it("没有引用文本时原样返回", () => {
    const input = messages();
    expect(applyQuote(input, "q", "", null, null)).toBe(input);
  });
});

describe("normalizeForMatch（渲染文本匹配）", () => {
  it("去掉强调、行内代码、列表符号、标题与链接", () => {
    const md = "## 标题\n\n- **加粗** 与 `code()`\n- 链接 [文档](https://x.y)";
    const flat = normalizeForMatch(md);
    expect(flat).toContain("标题");
    expect(flat).toContain("加粗 与 code()");
    expect(flat).toContain("链接 文档");
    expect(flat).not.toContain("**");
    expect(flat).not.toContain("`");
    expect(flat).not.toContain("- ");
  });
});

describe("locateQuote（Markdown 答案里的引用定位）", () => {
  const MD_ANSWER = [
    "## 方法",
    "",
    "这里用了 **高效液相色谱（HPLC）** 来检测微囊藻毒素。",
    "",
    "1. 取样",
    "2. 离心",
  ].join("\n");

  it("原文能直接命中时用 exact（哪怕这段被 ** 包裹，子串仍存在）", () => {
    const bold = locateQuote(MD_ANSWER, "高效液相色谱（HPLC）");
    expect(bold?.mode).toBe("exact");
    expect(bold?.target).toBe("高效液相色谱（HPLC）");

    const exact = locateQuote(MD_ANSWER, "来检测微囊藻毒素");
    expect(exact?.mode).toBe("exact");
    expect(exact?.target).toBe("来检测微囊藻毒素");
  });

  it("选中渲染后文本（不含 ** / 列表符号）也能定位到段落", () => {
    const loc = locateQuote(MD_ANSWER, "这里用了 高效液相色谱（HPLC） 来检测微囊藻毒素。");
    expect(loc).not.toBeNull();
    expect(loc?.mode).toBe("paragraph");
    expect(loc?.index).toBe(2);
    expect(loc?.target).toContain("高效液相色谱（HPLC）");

    // 列表是连续行，会被视作同一段（段落 = 连续非空行）
    const listItem = locateQuote(MD_ANSWER, "离心");
    expect(listItem).not.toBeNull();
    expect(listItem?.target).toContain("离心");
  });

  it("选区跨段：用逐渐缩短的前缀定位到起始段", () => {
    const loc = locateQuote(MD_ANSWER, "来检测微囊藻毒素。取样 离心");
    expect(loc).not.toBeNull();
    expect(loc?.index).toBe(2);
  });

  it("完全对不上时返回 null（交给兜底逻辑）", () => {
    expect(locateQuote(MD_ANSWER, "这段文字根本不存在")).toBeNull();
  });
});
