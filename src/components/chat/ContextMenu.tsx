/**
 * 右键菜单：复制、收藏、创建便签（占位）
 */
import { useEffect } from "react";
import { Copy, Star, StickyNote } from "lucide-react";
import { useChatStore } from "../../store/chatStore";
import { useUIStore } from "../../store/uiStore";
import { copyText } from "../../core/io/clipboard";

interface ContextMenuProps {
  x: number;
  y: number;
  nodeId: string;
  /** 右键落在哪条消息上：用户提问 / AI 回答 */
  role: "user" | "assistant";
  onClose: () => void;
}

export function ContextMenu({
  x,
  y,
  nodeId,
  role,
  onClose,
}: ContextMenuProps) {
  const toggleFavorite = useChatStore((s) => s.toggleFavorite);
  const createNoteFromMessage = useChatStore((s) => s.createNoteFromMessage);
  const repos = useChatStore((s) => s.repos);
  const setSidebar = useUIStore((s) => s.setSidebar);

  useEffect(() => {
    const handler = () => onClose();
    window.addEventListener("click", handler);
    window.addEventListener("blur", handler);
    return () => {
      window.removeEventListener("click", handler);
      window.removeEventListener("blur", handler);
    };
  }, [onClose]);

  /**
   * 复制：与消息悬浮卡片一致 —— 右键哪条就复制哪条，不加角色前缀。
   * 右键用户消息 → 复制问题；右键 AI 消息 → 复制回答原文（Markdown）。
   */
  const handleCopy = async () => {
    const node = await repos?.nodes.getNode(nodeId);
    if (node) {
      const text = role === "user" ? node.question : node.answer;
      const ok = await copyText(text ?? "");
      useChatStore.getState().setNotice(
        ok
          ? role === "user"
            ? "📋 已复制提问"
            : "📋 已复制 Markdown 原文"
          : "复制失败：剪贴板不可用"
      );
    }
    onClose();
  };

  const menuStyle: React.CSSProperties = {
    position: "fixed",
    top: Math.min(y, window.innerHeight - 200),
    left: Math.min(x, window.innerWidth - 200),
    zIndex: 100,
  };

  return (
    <div
      style={menuStyle}
      className="w-44 rounded-xl border border-neutral-200 bg-white py-1 shadow-lg"
      onClick={(e) => e.stopPropagation()}
    >
      <MenuItem icon={<Copy size={13} />} label="复制内容" onClick={handleCopy} />
      <MenuItem
        icon={<Star size={13} />}
        label="收藏 / 取消收藏"
        onClick={async () => {
          const node = await repos?.nodes.getNode(nodeId);
          const wasFav = node?.isFavorited;
          await toggleFavorite(nodeId);
          useChatStore.getState().setNotice(
            wasFav ? "已取消收藏" : "⭐ 已收藏"
          );
          onClose();
        }}
      />
      <MenuItem
        icon={<StickyNote size={13} />}
        label="创建便签"
        onClick={async () => {
          const note = await createNoteFromMessage(nodeId);
          if (note) setSidebar("right", true);
          onClose();
        }}
      />
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:text-neutral-300"
    >
      <span className="text-neutral-400">{icon}</span>
      {label}
    </button>
  );
}
