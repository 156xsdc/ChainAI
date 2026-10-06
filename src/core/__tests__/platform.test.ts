import { describe, expect, it } from "vitest";
import { isModPressed, MOD_LABEL } from "../platform";

describe("平台修饰键", () => {
  it("macOS 用 ⌘（Meta），按 Ctrl 不算", () => {
    expect(isModPressed({ metaKey: true, ctrlKey: false }, true)).toBe(true);
    expect(isModPressed({ metaKey: false, ctrlKey: true }, true)).toBe(false);
  });

  it("Windows / Linux 用 Ctrl，按 Win 键不算", () => {
    expect(isModPressed({ metaKey: false, ctrlKey: true }, false)).toBe(true);
    expect(isModPressed({ metaKey: true, ctrlKey: false }, false)).toBe(false);
  });

  it("两个都按下时都算（兼容外接键盘习惯）", () => {
    expect(isModPressed({ metaKey: true, ctrlKey: true }, true)).toBe(true);
    expect(isModPressed({ metaKey: true, ctrlKey: true }, false)).toBe(true);
  });

  it("提示文案：非 macOS 显示 Ctrl", () => {
    // 测试环境（node）没有 navigator，走默认分支
    expect(MOD_LABEL).toBe("Ctrl");
  });
});
