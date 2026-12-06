/**
 * 单条消息：用户（浅灰气泡）/ AI（Markdown 全文）
 * AI 消息 hover 时底部弹出操作条：版本切换 / 重新生成 / 复制 / 收藏
 */
import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Brain,
  ChevronLeft,
  Paperclip,
  ChevronRight,
  Copy,
  Pencil,
  Quote,
  RefreshCw,
  Star,
} from "lucide-react";
import type { ChatStreamItem } from "../../store/chatStore";
import { useChatStore } from "../../store/chatStore";
import { Markdown } from "./Markdown";
import { copyText } from "../../core/io/clipboard";

interface MessageItemProps {
  item: Extract<ChatStreamItem, { kind: "message" }>;
  isStreaming?: boolean;
  onContextMenu: (e: React.MouseEvent, nodeId: string) => void;
}

export const MessageItem = memo(function MessageItem({
  item,
  isStreaming,
  onContextMenu,
}: MessageItemProps) {
  const repos = useChatStore((s) => s.repos);
  const streaming = useChatStore((s) => s.streaming);
  const toggleFavorite = useChatStore((s) => s.toggleFavorite);
  const setNotice = useChatStore((s) => s.setNotice);
  const setQuote = useChatStore((s) => s.setQuote);
  const streamingReasoning = useChatStore((s) => s.streamingReasoning);
  const regenerate = useChatStore((s) => s.regenerate);
  const editQuestion = useChatStore((s) => s.editQuestion);
  const switchAnswer = useChatStore((s) => s.switchAnswer);
  // 思考过程展开态（默认折叠）
  const [reasoningOpen, setReasoningOpen] = useState(false);
  /** 用户消息：修改提问（仅末尾节点可用） */
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const editRef = useRef<HTMLTextAreaElement>(null);

  // 版本信息（当前版本号 + 总数），用于切换箭头
  const [verInfo, setVerInfo] = useState<{ current: number; total: number } | null>(null);
  // 引用弹窗：选中 AI 回答文本后弹出
  const msgRef = useRef<HTMLDivElement>(null);
  const [quotePopup, setQuotePopup] = useState<{
    x: number;
    y: number;
    text: string;
  } | null>(null);
  /** mousedown 时的选区快照：用于区分"新拖选"与"点击" */
  const mousedownSelection = useRef("");

  // 全局记录 mousedown 时的选区（任何位置）
  useEffect(() => {
    const record = () => {
      mousedownSelection.current = window.getSelection()?.toString() ?? "";
    };
    document.addEventListener("mousedown", record);
    return () => document.removeEventListener("mousedown", record);
  }, []);

  // 点击其他位置关闭引用弹窗
  useEffect(() => {
    if (!quotePopup) return;
    const close = () => setQuotePopup(null);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [quotePopup]);

  /** AI 消息内选中文本 → 弹出引用按钮（仅"新拖选"触发，点击不弹） */
  const handleMouseUp = () => {
    if (item.role !== "assistant" || isStreaming) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length < 2) return;
    // 选区与 mousedown 时相同 = 点击而非新拖选（避免"关不掉"）
    if (text === mousedownSelection.current) return;
    const container = msgRef.current;
    if (!container) return;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    setQuotePopup({
      x: rect.left + rect.width / 2,
      y: rect.top,
      text,
    });
  };

  /** 复制提问（用户消息悬浮卡片；与右键「复制」同一口径） */
  const handleCopyQuestion = async () => {
    const ok = await copyText(item.content);
    setNotice(ok ? "📋 已复制提问" : "复制失败：剪贴板不可用");
  };

  /** 引用：把选中内容钉到输入框 */
  const handleQuote = () => {
    if (!quotePopup) return;
    setQuote({ nodeId: item.nodeId, text: quotePopup.text });
    window.getSelection()?.removeAllRanges();
    setQuotePopup(null);
    setNotice("📎 已引用，可在输入框继续提问");
  };

  useEffect(() => {
    // 流式期间版本信息不参与渲染（箭头已隐藏），跳过查询避免每次增量都查库
    if (isStreaming) return;
    let cancelled = false;
    if (!repos) return;
    void (async () => {
      const [versions, node] = await Promise.all([
        repos.answerVersions.list(item.nodeId),
        repos.nodes.getNode(item.nodeId),
      ]);
      if (cancelled) return;
      setVerInfo({
        current: node?.answerVersion ?? 1,
        total: versions.length,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [repos, item.nodeId, item.content, isStreaming]);

  if (item.role === "user") {
    return (
      <div
        className="group/qmsg relative flex justify-end"
        onContextMenu={(e) => onContextMenu(e, item.nodeId)}
      >
        <div className="max-w-[82%]">
          {editing ? (
            <div className="rounded-2xl border border-neutral-400 bg-white px-3 py-2">
              <textarea
                ref={editRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setEditing(false);
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    const next = draft.trim();
                    if (!next) return;
                    setEditing(false);
                    void editQuestion(item.nodeId, next);
                  }
                }}
                rows={Math.min(8, Math.max(2, draft.split("\n").length))}
                className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-neutral-800 outline-none"
                style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
              />
              <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-neutral-400">
                <span>
                  Enter 发送并重新生成 · Esc 取消 · 旧回答会保留为历史版本
                </span>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    className="rounded px-1.5 py-0.5 hover:bg-neutral-100"
                    onClick={() => setEditing(false)}
                  >
                    取消
                  </button>
                  <button
                    className="rounded bg-neutral-800 px-2 py-0.5 text-white hover:bg-neutral-700 disabled:bg-neutral-200 disabled:text-neutral-400"
                    disabled={!draft.trim()}
                    onClick={() => {
                      const next = draft.trim();
                      if (!next) return;
                      setEditing(false);
                      void editQuestion(item.nodeId, next);
                    }}
                  >
                    发送
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="group/bubble relative">
              <div
                className="select-text rounded-2xl border border-neutral-200 bg-neutral-100 px-4 py-2.5 text-[13.5px] leading-relaxed text-neutral-800"
                style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
                onDoubleClick={() => {
                  if (!item.canEditQuestion) return;
                  setDraft(item.content);
                  setEditing(true);
                  requestAnimationFrame(() => {
                    editRef.current?.focus();
                    editRef.current?.setSelectionRange(
                      item.content.length,
                      item.content.length
                    );
                  });
                }}
                title={item.canEditQuestion ? "双击修改提问（会重新生成回答）" : undefined}
              >
                {item.content}
              </div>
            </div>
          )}
          {/* 附带资料：文档名 + 页码范围 */}
          {item.docRefs && item.docRefs.length > 0 && (
            <div className="mt-1 flex flex-wrap justify-end gap-1.5">
              {item.docRefs.map((ref) => (
                <span
                  key={ref.docId}
                  className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2 py-1 text-[10px] text-neutral-500"
                  title={`${ref.name}（第 ${ref.pages === "all" ? "全部" : ref.pages} 页）`}
                >
                  {ref.kind === "image" && ref.thumb ? (
                    <img
                      src={ref.thumb}
                      alt=""
                      className="h-4 w-4 shrink-0 rounded border border-neutral-200 object-cover"
                    />
                  ) : (
                    <Paperclip size={9} className="shrink-0 text-neutral-400" />
                  )}
                  <span className="max-w-[180px] truncate">{ref.name}</span>
                  {ref.kind !== "image" && (
                    <span className="shrink-0 text-neutral-400">
                      {ref.pages === "all" ? "全部" : `p.${ref.pages}`}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
          {/* 引用内容：钉在发送的消息下方，单行截断 */}
          {item.quote && (
            <div
              className="mt-1 flex select-text items-center gap-1.5 rounded-lg border border-neutral-200 border-l-2 border-l-neutral-400 bg-neutral-50 px-2.5 py-1.5"
              title={item.quote}
            >
              <Quote size={10} className="shrink-0 text-neutral-400" />
              <span className="truncate text-[11px] leading-relaxed text-neutral-500">
                {item.quote}
              </span>
            </div>
          )}
        </div>

        {/* hover 底部操作条（与 AI 消息同一形式） */}
        {!streaming && (
          <div className="pointer-events-none absolute -bottom-3 right-0 z-10 flex items-center gap-0.5 rounded-full border border-neutral-200 bg-white px-1 py-0.5 opacity-0 shadow-sm transition-opacity group-hover/qmsg:pointer-events-auto group-hover/qmsg:opacity-100">
            <button
              className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              title="复制提问"
              onClick={() => void handleCopyQuestion()}
            >
              <Copy size={11.5} />
            </button>
            {item.canEditQuestion && (
              <button
                className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
                title="修改提问并重新生成"
                onClick={() => {
                  setDraft(item.content);
                  setEditing(true);
                  requestAnimationFrame(() => {
                    editRef.current?.focus();
                    editRef.current?.setSelectionRange(
                      item.content.length,
                      item.content.length
                    );
                  });
                }}
              >
                <Pencil size={11.5} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const handleCopyMarkdown = async () => {
    const node = await repos?.nodes.getNode(item.nodeId);
    const text = node?.answer ?? item.content;
    await navigator.clipboard.writeText(text);
    setNotice("📋 已复制 Markdown 原文");
  };

  const hasVersions = (verInfo?.total ?? 0) > 1;

  return (
    <div
      ref={msgRef}
      className="group/msg relative"
      onContextMenu={(e) => onContextMenu(e, item.nodeId)}
      onMouseUp={handleMouseUp}
    >
      {/* 思考过程（默认折叠，展开/收起完全由用户控制） */}
      {(() => {
        const reasoningText = isStreaming
          ? (streamingReasoning[item.nodeId] ?? item.reasoning)
          : item.reasoning;
        if (!reasoningText) return null;
        const open = reasoningOpen;
        return (
          <div className="mb-2 overflow-hidden rounded-lg border border-neutral-100 bg-neutral-50">
            <button
              className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-neutral-400 hover:bg-neutral-100/60"
              onClick={() => setReasoningOpen((v) => !v)}
            >
              <Brain size={12} className="shrink-0" />
              <span className="shrink-0">思考过程</span>
              <span className="ml-auto shrink-0">{open ? "▾ 收起" : "▸ 展开"}</span>
            </button>
            {open && (
              <div className="max-h-64 overflow-y-auto whitespace-pre-wrap border-t border-neutral-100 px-3 py-2 text-[11.5px] leading-relaxed text-neutral-500 select-text">
                {reasoningText}
              </div>
            )}
          </div>
        );
      })()}

      {isStreaming ? (
        // 流式期间用纯文本渲染（省 CPU），结束后统一渲染 Markdown
        <div className="whitespace-pre-wrap text-[13.5px] leading-7 text-neutral-800">
          {item.content}
          <StreamingCursor />
        </div>
      ) : item.content.trim() ? (
        <Markdown content={item.content} />
      ) : (
        // 模型只给了思考过程（或输出被长度上限截断）：正文为空也要有可见占位，
        // 否则消息是"隐形"的，用户会以为回复丢了
        <div className="text-[13px] leading-relaxed text-neutral-400">
          （模型没有输出正文，可展开上方「思考过程」查看，或点 ↻ 重新生成）
        </div>
      )}

      {/* 选中文本后弹出的引用按钮 */}
      {quotePopup && (
        <div
          className="fixed z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1.5 shadow-lg"
          style={{
            top: Math.max(8, quotePopup.y - 42),
            left: Math.min(
              Math.max(70, quotePopup.x),
              window.innerWidth - 70
            ),
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <Quote size={12} className="shrink-0 text-neutral-500" />
          <button
            className="whitespace-nowrap text-xs font-medium text-neutral-700 hover:text-neutral-900"
            onClick={handleQuote}
          >
            引用
          </button>
        </div>
      )}

      {/* hover 底部操作条 */}
      <div className="pointer-events-none absolute -bottom-3 right-0 z-10 flex items-center gap-0.5 rounded-full border border-neutral-200 bg-white px-1 py-0.5 opacity-0 shadow-sm transition-opacity group-hover/msg:pointer-events-auto group-hover/msg:opacity-100">
        {/* 版本切换箭头 */}
        {hasVersions && !streaming && (
          <>
            <button
              className="flex h-6 items-center rounded-full pl-1 pr-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              title="上一个版本"
              disabled={verInfo!.current <= 1}
              onClick={() => void switchAnswer(item.nodeId, -1)}
            >
              <ChevronLeft size={12} />
            </button>
            <span className="text-[9px] text-neutral-400">
              {verInfo!.current}/{verInfo!.total}
            </span>
            <button
              className="flex h-6 items-center rounded-full pl-0.5 pr-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
              title="下一个版本"
              disabled={verInfo!.current >= verInfo!.total}
              onClick={() => void switchAnswer(item.nodeId, 1)}
            >
              <ChevronRight size={12} />
            </button>
          </>
        )}
        {/* 重新生成 */}
        <button
          className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-40"
          title="重新生成（保留历史版本）"
          disabled={streaming}
          onClick={() => void regenerate(item.nodeId)}
        >
          <RefreshCw size={11.5} />
        </button>
        <button
          className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
          title="复制为 Markdown"
          onClick={() => void handleCopyMarkdown()}
        >
          <Copy size={12} />
        </button>
        <button
          className={`flex h-6 w-6 items-center justify-center rounded-full hover:bg-neutral-100 ${
            item.isFavorited
              ? "text-amber-500"
              : "text-neutral-400 hover:text-neutral-700"
          }`}
          title={item.isFavorited ? "取消收藏" : "收藏"}
          onClick={() => void toggleFavorite(item.nodeId)}
        >
          <Star size={12} fill={item.isFavorited ? "currentColor" : "none"} />
        </button>
      </div>
    </div>
  );
});

function StreamingCursor() {
  return (
    <span
      className="ml-0.5 inline-block h-3.5 w-[7px] animate-pulse rounded-[1px] bg-neutral-400 align-text-bottom"
      style={{ animationDuration: "0.8s" } as CSSProperties}
    />
  );
}
