/**
 * 平台差异小工具：快捷键修饰键（macOS 用 ⌘，其他平台用 Ctrl）
 * 说明：不用引入 @tauri-apps/plugin-os，UA 判定足够可靠（WKWebView 含 "Mac"）。
 */

/** 是否 macOS */
export const IS_MAC =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);

/** 修饰键显示名：macOS → ⌘，其他 → Ctrl */
export const MOD_LABEL = IS_MAC ? "⌘" : "Ctrl";

/** 快捷键是否按下了本平台的修饰键（macOS 用 Meta，其他用 Ctrl） */
export function isModPressed(
  e: { metaKey: boolean; ctrlKey: boolean },
  isMac: boolean = IS_MAC
): boolean {
  return isMac ? e.metaKey : e.ctrlKey;
}
