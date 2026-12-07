import { describe, it, expect } from "vitest";
import {
  deriveNoteTitle,
  normalizePath,
  pickOrphanFiles,
  relativeCategory,
  type NoteFileEntry,
} from "../repair";

describe("normalizePath", () => {
  it("统一分隔符，便于跨平台比较", () => {
    expect(normalizePath("C:\\a\\b\\c.md", true)).toBe("c:/a/b/c.md");
    expect(normalizePath("/a/b/c.md", false)).toBe("/a/b/c.md");
  });

  it("Windows 模式忽略大小写，POSIX 模式区分", () => {
    expect(normalizePath("C:\\Notes\\A.md", true)).toBe("c:/notes/a.md");
    expect(normalizePath("/Notes/A.md", false)).toBe("/Notes/A.md");
  });
});

describe("relativeCategory", () => {
  const root = "/data/notes";
  it("根目录下的文件没有分类", () => {
    expect(relativeCategory("/data/notes/a.md", root)).toBe("");
  });
  it("子目录作为分类，支持多级", () => {
    expect(relativeCategory("/data/notes/学校资料/a.md", root)).toBe("学校资料");
    expect(relativeCategory("/data/notes/项目A/子项目/b.md", root)).toBe(
      "项目A/子项目"
    );
  });
  it("不在根目录下返回空", () => {
    expect(relativeCategory("/other/a.md", root)).toBe("");
  });

  it("Windows 下盘符/目录名大小写可不同，但分类保留原始大小写", () => {
    // 目录名「项目A」不能变成「项目a」（以前把比较用的 key 直接返回了）
    expect(
      relativeCategory("C:\\Data\\Notes\\项目A\\子项目\\b.md", "c:\\data\\notes", true)
    ).toBe("项目A/子项目");
    // POSIX 区分大小写：前缀不同则不认
    expect(
      relativeCategory("/data/NOTES/项目A/b.md", "/data/notes", false)
    ).toBe("");
  });
});

describe("deriveNoteTitle", () => {
  it("取第一个非空行，去掉标题符号", () => {
    expect(deriveNoteTitle("\n\n# 会议纪要\n内容", "x.md")).toBe("会议纪要");
    expect(deriveNoteTitle("- 待办：修复 bug", "x.md")).toBe("待办：修复 bug");
  });
  it("空内容回退文件名", () => {
    expect(deriveNoteTitle("   \n\n", "旧笔记.md")).toBe("旧笔记");
  });
  it("过长截断", () => {
    const title = deriveNoteTitle("长".repeat(80), "x.md");
    expect(title).toHaveLength(41); // 40 + 省略号
  });
});

describe("pickOrphanFiles", () => {
  const file = (path: string): NoteFileEntry => ({
    path,
    category: "",
    fileName: path.split("/").pop() ?? "",
  });

  it("只挑出 DB 里没有的路径", () => {
    const files = [file("/n/a.md"), file("/n/b.md"), file("/n/c.md")];
    const orphans = pickOrphanFiles(files, ["/n/a.md", "/n/c.md"]);
    expect(orphans.map((f) => f.path)).toEqual(["/n/b.md"]);
  });

  it("分隔符不同但指向同一文件时视为已存在", () => {
    const files = [file("/n/a.md")];
    expect(pickOrphanFiles(files, ["/n/a.md"])).toHaveLength(0);
  });
});
