/**
 * 上下文窗口解析：模型配置优先 → 全局自动学习值 → 兜底 8000
 *
 * 背景：之前只有 settings["ai.contextLimit"] 一个来源（默认 8000，靠 API 报
 * 超限后"自动学习"改写），AI 配置里的"最大 Token"其实是输出上限 maxTokens，
 * 用户改了它当然不会影响上下文预检。
 */
export const DEFAULT_CONTEXT_LIMIT = 8000;
/** 低于这个值的"窗口"基本没有意义，视为未设置 */
const MIN_VALID = 1000;

export function resolveContextLimit(
  config: { contextLimit?: number } | null | undefined,
  stored?: number | null
): number {
  if (config?.contextLimit && config.contextLimit >= MIN_VALID) {
    return Math.round(config.contextLimit);
  }
  if (stored && stored >= MIN_VALID) return Math.round(stored);
  return DEFAULT_CONTEXT_LIMIT;
}
