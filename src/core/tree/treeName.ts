/**
 * 树命名工具（纯函数，便于单测）
 *
 * 规则：
 * - 新建树若仍是占位名（空 / 默认树 / 新树），在发出第一条消息后
 *   用该消息前 5 个字命名，这样多棵树不会都叫「默认树」分不清
 * - 树名重复时追加序号（"… 2"、"… 3"），避免切换树菜单里两行一模一样
 */

/** 占位名：只有仍是这些名字时才自动改名（用户改过就不动） */
export const AUTO_TREE_NAMES = ["", "默认树", "新树"];

/** 是否仍是占位名（可被自动命名覆盖） */
export function isAutoTreeName(name: string | null | undefined): boolean {
  return AUTO_TREE_NAMES.includes((name ?? "").trim());
}

/** 用一条消息生成树名/分支名：压缩空白 + 取前 maxLen 个字 */
export function treeNameFromMessage(text: string, maxLen = 5): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  return clean.slice(0, maxLen);
}

/** 分支名截取长度（与 getBranchLabel 的问题截断保持一致） */
export const BRANCH_NAME_MAX = 14;

/** 分支的占位名（只有仍是这些名字时才会被自动命名） */
export const AUTO_BRANCH_NAMES = ["", "新分支"];

/** 分支名是否仍是占位名 */
export function isAutoBranchName(name: string | null | undefined): boolean {
  return AUTO_BRANCH_NAMES.includes((name ?? "").trim());
}

/** 去重：与已有名字冲突时追加 " 2"、" 3"… */
export function uniqueTreeName(base: string, existing: string[]): string {
  const name = (base ?? "").trim() || "新树";
  if (!existing.includes(name)) return name;
  let i = 2;
  while (existing.includes(`${name} ${i}`)) i += 1;
  return `${name} ${i}`;
}
