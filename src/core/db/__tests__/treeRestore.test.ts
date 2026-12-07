/**
 * 方案 C 回归：删树后从回收站恢复
 * - 恢复时用「原树名」重建（而不是用节点提问临时命名）
 * - 多棵同名树恢复时自动加序号
 * - 没记原树信息时退回「用提问命名」的老行为
 * - 启动期修复孤儿节点（tree_id 指向已不存在的树）
 */
import { describe, expect, it } from "vitest";
import { initSchema } from "../index";
import { createTestDb } from "./helpers";

/** 复刻 chatStore.deleteTrees：软删除 + 记原树信息 + 删会话 + 删树 */
async function deleteTreeLike(
  repos: Awaited<ReturnType<typeof createTestDb>>,
  treeId: string,
  treeName: string,
  withOrigin = true
) {
  const nodes = await repos.nodes.getAllActive(treeId);
  const ids = nodes.map((n) => n.id);
  await repos.nodes.softDeleteMany(ids);
  await repos.recycleBin.addMany(
    ids,
    withOrigin ? { id: treeId, name: treeName } : null
  );
  await repos.backend.execute(
    `DELETE FROM sessions WHERE start_node_id IN (SELECT id FROM nodes WHERE tree_id = ?)`,
    [treeId]
  );
  await repos.trees.remove(treeId);
  return ids;
}

describe("删树 → 回收站恢复（方案 C）", () => {
  it("恢复时按原树名重建，而不是用节点提问命名", async () => {
    const repos = await createTestDb();
    // 生产（tauri-plugin-sql）默认不启用外键；测试库默认开启，这里关掉以复刻真实环境
    await repos.backend.execute("PRAGMA foreign_keys = OFF");

    const tree = await repos.trees.create("古埃及专题");
    const n1 = await repos.nodes.createNode({
      question: "跟我讲讲古埃及好吗",
      treeId: tree.id,
    });
    const n2 = await repos.nodes.createNode({ question: "继续", treeId: tree.id });
    await repos.nodes.addEdge(n1.id, n2.id, "inherit");

    const ids = await deleteTreeLike(repos, tree.id, tree.name);
    expect(ids).toHaveLength(2);

    const res = await repos.recycleBin.restore(n1.id);
    expect(res.restoredNodes).toBe(2);
    expect(res.newTrees).toHaveLength(1);
    // 关键：树名 = 原树名，而不是「跟我讲讲古埃及好吗」
    expect(res.newTrees[0].name).toBe("古埃及专题");

    const active = await repos.nodes.getAllActive(res.newTrees[0].id);
    expect(active.map((n) => n.id).sort()).toEqual([n1.id, n2.id].sort());
  });

  it("恢复两棵同名树时自动加序号，不互相覆盖", async () => {
    const repos = await createTestDb();
    await repos.backend.execute("PRAGMA foreign_keys = OFF");

    const treeA = await repos.trees.create("同名树");
    const a1 = await repos.nodes.createNode({ question: "A", treeId: treeA.id });
    const treeB = await repos.trees.create("同名树");
    const b1 = await repos.nodes.createNode({ question: "B", treeId: treeB.id });

    await deleteTreeLike(repos, treeA.id, treeA.name);
    await deleteTreeLike(repos, treeB.id, treeB.name);

    const r1 = await repos.recycleBin.restore(a1.id);
    const r2 = await repos.recycleBin.restore(b1.id);
    expect(r1.newTrees[0].name).toBe("同名树");
    expect(r2.newTrees[0].name).toBe("同名树 (2)");

    // 两次恢复互不影响：各自挂着各自的节点
    const inA = await repos.nodes.getAllActive(r1.newTrees[0].id);
    const inB = await repos.nodes.getAllActive(r2.newTrees[0].id);
    expect(inA.map((n) => n.id)).toEqual([a1.id]);
    expect(inB.map((n) => n.id)).toEqual([b1.id]);
  });

  it("没记原树信息（老数据）时退回「用提问命名」", async () => {
    const repos = await createTestDb();
    await repos.backend.execute("PRAGMA foreign_keys = OFF");

    const tree = await repos.trees.create("某个树");
    const n1 = await repos.nodes.createNode({
      question: "这是这条恢复链路的第一个问题",
      treeId: tree.id,
    });

    await deleteTreeLike(repos, tree.id, tree.name, false);
    const res = await repos.recycleBin.restore(n1.id);
    expect(res.newTrees[0].name).toBe("这是这条恢复链路的第一个问题");
  });

  it("initSchema 修复指向已删除树的孤儿节点", async () => {
    const repos = await createTestDb();
    await repos.backend.execute("PRAGMA foreign_keys = OFF");

    const tree = await repos.trees.create("树A");
    const node = await repos.nodes.createNode({ question: "孤儿", treeId: tree.id });
    // 制造孤儿：tree_id 指向不存在的树
    await repos.backend.execute(
      `UPDATE nodes SET tree_id = 'ghost-tree' WHERE id = ?`,
      [node.id]
    );

    // 应用每次启动都会跑 initSchema
    await initSchema(repos.backend);

    const fixed = await repos.nodes.getNode(node.id);
    const treeIds = (await repos.trees.list()).map((t) => t.id);
    expect(fixed?.treeId).toBeTruthy();
    expect(treeIds).toContain(fixed?.treeId);
  });
});

describe("树名去重（treeRepo.create）", () => {
  it("同名树自动追加 (2) (3)，不会出现两行同名", async () => {
    const repos = await createTestDb();
    const a = await repos.trees.create("我的项目");
    const b = await repos.trees.create("我的项目");
    const c = await repos.trees.create("我的项目");
    expect(a.name).toBe("我的项目");
    expect(b.name).toBe("我的项目 (2)");
    expect(c.name).toBe("我的项目 (3)");
    // createTestDb 里已经有「默认树」，同名也要让开
    const d = await repos.trees.create("默认树");
    expect(d.name).toBe("默认树 (2)");
  });
});
