/**
 * 树名规则（纯函数，便于单测）
 *
 * - 新建树若仍是占位名（空 / 新树 / 默认树），在发出第一条消息后
 *   自动用该消息前 20 个字命名，避免一堆「默认树」分不清
 * - 名字重复时追加 (2) (3)…，切换树菜单里不会出现两行一模一样
 *   （看起来像"后面的树把前面的覆盖了"）
 */

/** 树名最大长度（含省略号前的内容） */
export const TREE_NAME_MAX = 20;

/** 占位名：仍是这些名字时才会被自动命名（用户改过的名字不动） */
export const PLACEHOLDER_TREE_NAMES = ["", "新树", "默认树"];

/** 空提问时的兜底树名 */
export const FALLBACK_TREE_NAME = "恢复的树";

/** 是否仍是占位名（可被自动命名覆盖） */
export function isPlaceholderTreeName(
  name: string | null | undefined
): boolean {
  return PLACEHOLDER_TREE_NAMES.includes((name ?? "").trim());
}

/** 用一条消息生成树名：压平空白、截断 max 字（超出加省略号） */
export function questionToTreeName(
  question: string,
  max = TREE_NAME_MAX
): string {
  const flat = (question ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return FALLBACK_TREE_NAME;
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 去重：重名追加 (2) (3)…，并把最终名字写回 used */
export function uniqueTreeName(base: string, used: Set<string>): string {
  const name = (base ?? "").trim() || "新树";
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  let i = 2;
  while (used.has(`${name} (${i})`)) i += 1;
  const next = `${name} (${i})`;
  used.add(next);
  return next;
}
