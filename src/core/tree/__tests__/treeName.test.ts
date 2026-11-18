import { describe, expect, it } from "vitest";
import {
  BRANCH_NAME_MAX,
  isAutoBranchName,
  isAutoTreeName,
  treeNameFromMessage,
  uniqueTreeName,
} from "../treeName";

describe("树命名", () => {
  it("用第一条消息的前 5 个字命名", () => {
    expect(treeNameFromMessage("新生报到指南请查收")).toBe("新生报到指");
    expect(treeNameFromMessage("能跟我讲讲四大文明古国吗")).toBe("能跟我讲讲");
    expect(treeNameFromMessage("你好")).toBe("你好");
  });

  it("压缩空白后再取前 5 个字", () => {
    expect(treeNameFromMessage("  你好   世界  ")).toBe("你好 世界");
    expect(treeNameFromMessage("\n\n第一行\n第二行")).toBe("第一行 第");
    expect(treeNameFromMessage("")).toBe("");
  });

  it("占位名才会被自动命名，用户改过的名字保持不动", () => {
    expect(isAutoTreeName("")).toBe(true);
    expect(isAutoTreeName("默认树")).toBe(true);
    expect(isAutoTreeName(" 新树 ")).toBe(true);
    expect(isAutoTreeName("我的项目")).toBe(false);
    expect(isAutoTreeName("恢复的树")).toBe(false);
  });

  it("分支占位名判定 + 分支名截取长度", () => {
    expect(isAutoBranchName("")).toBe(true);
    expect(isAutoBranchName(" 新分支 ")).toBe(true);
    expect(isAutoBranchName("能跟我讲讲四大文明")).toBe(false);
    expect(BRANCH_NAME_MAX).toBe(14);
    expect(treeNameFromMessage("能跟我讲讲四大文明古国吗", BRANCH_NAME_MAX)).toBe(
      "能跟我讲讲四大文明古国吗".slice(0, 14)
    );
  });

  it("重名自动加序号，避免切换树里两行一样", () => {
    expect(uniqueTreeName("新建树", [])).toBe("新建树");
    expect(uniqueTreeName("新建树", ["新建树"])).toBe("新建树 2");
    expect(uniqueTreeName("新建树", ["新建树", "新建树 2"])).toBe("新建树 3");
    // 空名兜底
    expect(uniqueTreeName("   ", [])).toBe("新树");
  });
});
