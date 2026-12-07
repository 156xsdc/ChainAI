import { describe, expect, it } from "vitest";
import {
  isPlaceholderTreeName,
  questionToTreeName,
  TREE_NAME_MAX,
  uniqueTreeName,
} from "../treeName";

describe("树自动命名", () => {
  it("用第一条消息的前 20 字命名（超出加省略号）", () => {
    expect(questionToTreeName("能跟我讲讲四大文明古国吗")).toBe(
      "能跟我讲讲四大文明古国吗"
    );
    const long = "这是一条很长很长的问题".repeat(5);
    const name = questionToTreeName(long);
    expect(TREE_NAME_MAX).toBe(20);
    expect(name).toBe(`${long.slice(0, 20)}…`);
  });

  it("压平空白后再截取", () => {
    expect(questionToTreeName("  你好   世界  ")).toBe("你好 世界");
    expect(questionToTreeName("\n\n第一行\n第二行")).toBe("第一行 第二行");
  });

  it("空提问回退「恢复的树」", () => {
    expect(questionToTreeName("")).toBe("恢复的树");
    expect(questionToTreeName("   \n  ")).toBe("恢复的树");
  });

  it("只有占位名才会被自动命名", () => {
    expect(isPlaceholderTreeName("")).toBe(true);
    expect(isPlaceholderTreeName("新树")).toBe(true);
    expect(isPlaceholderTreeName(" 默认树 ")).toBe(true);
    expect(isPlaceholderTreeName("古埃及专题")).toBe(false);
    expect(isPlaceholderTreeName("默认树 (2)")).toBe(false);
  });

  it("重名追加 (2) (3)…，并写回 used 集合", () => {
    const used = new Set<string>();
    expect(uniqueTreeName("同名树", used)).toBe("同名树");
    expect(uniqueTreeName("同名树", used)).toBe("同名树 (2)");
    expect(uniqueTreeName("同名树", used)).toBe("同名树 (3)");
    expect([...used]).toEqual(["同名树", "同名树 (2)", "同名树 (3)"]);
    // 空名兜底
    expect(uniqueTreeName("   ", new Set())).toBe("新树");
  });
});
