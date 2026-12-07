import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../../db/__tests__/helpers";
import type { AppRepositories } from "../../db";
import { rewriteStoredPaths } from "../installMigration";

describe("rewriteStoredPaths（安装目录迁移后改路径）", () => {
  let repos: AppRepositories;
  const OLD = "C:\\tongtu";
  const NEW = "C:\\Users\\u\\AppData\\Roaming\\com.16576.chainai";

  beforeEach(async () => {
    repos = await createTestDb();
  });

  it("把便签与资料的绝对路径前缀替换到新目录", async () => {
    const tree = await repos.trees.create("迁移树");
    const doc = await repos.documents.create({
      treeId: tree.id,
      name: "a.pdf",
      filePath: `${OLD}\\attachments\\a.pdf`,
      pages: ["x"],
    });
    // 便签直接写库（noteService 走文件系统，这里只验证 SQL 改写）
    await repos.backend.execute(
      `INSERT INTO notes (id, title, file_path, category, color, node_id, tags, created_at, updated_at)
       VALUES (?, ?, ?, '', '#fafafa', NULL, '[]', datetime('now'), datetime('now'))`,
      ["n1", "便签", `${OLD}\\notes\\a.md`]
    );

    await rewriteStoredPaths(repos.backend, OLD, NEW);

    const docAfter = await repos.documents.getById(doc.id);
    expect(docAfter?.filePath).toBe(`${NEW}\\attachments\\a.pdf`);

    const notes = await repos.backend.select<{ file_path: string }>(
      "SELECT file_path FROM notes WHERE id = 'n1'"
    );
    expect(notes[0].file_path).toBe(`${NEW}\\notes\\a.md`);
  });

  it("只替换前缀匹配的路径，其它路径不动", async () => {
    const tree = await repos.trees.create("t");
    const other = await repos.documents.create({
      treeId: tree.id,
      name: "b.pdf",
      filePath: "D:\\elsewhere\\b.pdf",
      pages: [],
    });

    await rewriteStoredPaths(repos.backend, OLD, NEW);

    expect((await repos.documents.getById(other.id))?.filePath).toBe(
      "D:\\elsewhere\\b.pdf"
    );
  });

  it("from/to 相同或为空时什么都不做", async () => {
    const tree = await repos.trees.create("t");
    const doc = await repos.documents.create({
      treeId: tree.id,
      name: "c.pdf",
      filePath: `${OLD}\\c.pdf`,
      pages: [],
    });
    await rewriteStoredPaths(repos.backend, OLD, OLD);
    await rewriteStoredPaths(repos.backend, "", NEW);
    expect((await repos.documents.getById(doc.id))?.filePath).toBe(
      `${OLD}\\c.pdf`
    );
  });
});
