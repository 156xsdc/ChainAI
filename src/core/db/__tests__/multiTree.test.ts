/**
 * 多树场景回归测试
 *
 * 这些用例描述"正确"行为——当前实现若违反则说明存在 bug。
 * 包含：
 * 1. Markdown 导入的节点应归属当前树（tree_id 不应为 NULL，否则树状图不可见）
 * 2. 清空一棵树的对话不应删除其他树的会话
 * 3. 回收站恢复中间节点不应产生孤儿节点
 * 4. 同一节点重复收藏不应产生重复记录
 */
import { describe, expect, it } from "vitest";
import { initSchema } from "../index";
import { createTestDb } from "./helpers";
import { importMarkdownAsTree } from "../../importExport/markdown";
import { TreeService } from "../../tree/treeService";

describe("多树场景", () => {
  it("Markdown 导入的节点应归属当前树（tree_id 非空）", async () => {
    const repos = await createTestDb();
    const tree = await repos.trees.create("树A");

    // 调用方（chatStore.importMarkdown）会传入当前树
    const root = await importMarkdownAsTree(
      repos,
      "# 问题1\n\n回答1\n\n## 子问题\n\n回答2",
      tree.id
    );
    expect(root).not.toBeNull();

    // 导入的根节点应归属树A
    const node = await repos.nodes.getNode(root!.id);
    expect(node?.treeId).toBe(tree.id);

    // 树A的图数据应能看到导入的节点（否则导入内容在树状图中不可见）
    const nodesInTree = await repos.nodes.getAllActive(tree.id);
    expect(nodesInTree.length).toBeGreaterThan(0);
  });

  it("清空一棵树不应删除其他树的会话", async () => {
    const repos = await createTestDb();
    const treeA = await repos.trees.create("树A");
    const treeB = await repos.trees.create("树B");

    // 两棵树各有分支会话
    const nodeA = await repos.nodes.createNode({ question: "A", treeId: treeA.id });
    await repos.sessions.create({ name: "A分支", startNodeId: nodeA.id });
    const nodeB = await repos.nodes.createNode({ question: "B", treeId: treeB.id });
    await repos.sessions.create({ name: "B分支", startNodeId: nodeB.id });

    // 复刻 chatStore.clearAllChat 修复后的会话清理 SQL（应只清理当前树 A）
    await repos.backend.execute(
      `DELETE FROM sessions WHERE is_active = 1 AND start_node_id IN (SELECT id FROM nodes WHERE tree_id = ?)`,
      [treeA.id]
    );

    // 树A的会话被清掉；树B的会话不受影响
    expect(await repos.sessions.getByStartNode(nodeA.id)).toBeNull();
    expect(await repos.sessions.getByStartNode(nodeB.id)).not.toBeNull();
  });

  it("回收站恢复中间节点不应产生孤儿（应恢复整条父链）", async () => {
    const repos = await createTestDb();
    const tree = await repos.trees.create("树A");
    const n1 = await repos.nodes.createNode({ question: "1", treeId: tree.id });
    const n2 = await repos.nodes.createNode({ question: "2", treeId: tree.id });
    await repos.nodes.addEdge(n1.id, n2.id, "inherit");
    const n3 = await repos.nodes.createNode({ question: "3", treeId: tree.id });
    await repos.nodes.addEdge(n2.id, n3.id, "inherit");

    // 删除 n1 整棵子树（与 deleteBranch 一致）
    for (const id of [n1.id, n2.id, n3.id]) {
      await repos.nodes.softDeleteNode(id);
      await repos.recycleBin.add(id);
    }

    // 只恢复中间节点 n2
    await repos.recycleBin.restore(n2.id);

    // 恢复后 n2 仍应通过边连接到活跃节点（不应是孤立点）
    const edges = await repos.nodes.getAllActiveEdges(tree.id);
    expect(edges.length).toBeGreaterThan(0);
  });

  it("删树后节点不再成为孤儿（改挂到下一棵树，tree_id 始终指向存在的树）", async () => {
    const repos = await createTestDb();
    // 生产环境（tauri-plugin-sql）默认不启用外键，删树不会级联删节点；
    // 测试库（better-sqlite3）默认开启，这里关掉以复刻真实环境
    await repos.backend.execute("PRAGMA foreign_keys = OFF");
    const treeA = await repos.trees.create("树A");
    const treeB = await repos.trees.create("树B");
    const n1 = await repos.nodes.createNode({ question: "旧树里的对话", treeId: treeA.id });
    const n2 = await repos.nodes.createNode({ question: "子节点", treeId: treeA.id });
    await repos.nodes.addEdge(n1.id, n2.id, "inherit");

    // 复刻 chatStore.deleteTree：软删除 + 回收站 + 删树 + 改挂节点
    await repos.nodes.softDeleteMany([n1.id, n2.id]);
    await repos.recycleBin.addMany([n1.id, n2.id]);
    await repos.trees.remove(treeA.id);
    await repos.trees.rehomeNodes(treeA.id, treeB.id);

    // 节点都挂到了存活的树上（不再指向已删除的树A）
    const list = await repos.trees.list();
    const treeIds = list.map((t) => t.id);
    const orphanCheck = await repos.backend.select<{ c: number }>(
      `SELECT COUNT(*) c FROM nodes WHERE tree_id NOT IN (SELECT id FROM trees)`
    );
    expect(orphanCheck[0].c).toBe(0);
    expect(treeIds).toContain(treeB.id);

    // 从回收站恢复：能重新出现在存活树的图数据里
    await repos.recycleBin.restore(n1.id, treeB.id);
    const active = await repos.nodes.getAllActive(treeB.id);
    expect(active.map((n) => n.id)).toEqual(expect.arrayContaining([n1.id, n2.id]));
    // 树状图连线也在（两节点仍连在一起）
    const edges = await repos.nodes.getAllActiveEdges(treeB.id);
    expect(edges.length).toBeGreaterThan(0);
  });

  it("回收站恢复孤儿节点（所属树已不存在）时自动挂到可用树", async () => {
    const repos = await createTestDb();
    await repos.backend.execute("PRAGMA foreign_keys = OFF");
    const tree = await repos.trees.create("树A");
    const node = await repos.nodes.createNode({ question: "孤儿", treeId: tree.id });
    await repos.nodes.softDeleteNode(node.id);
    await repos.recycleBin.add(node.id);
    // 直接删掉树行（模拟旧版本删树：FK 级联未生效，节点成孤儿）
    await repos.trees.remove(tree.id);
    const other = await repos.trees.create("树B");

    await repos.recycleBin.restore(node.id, other.id);

    const restored = await repos.nodes.getNode(node.id);
    expect(restored?.isActive).toBe(true);
    expect(restored?.treeId).toBe(other.id);
    expect((await repos.nodes.getAllActive(other.id)).map((n) => n.id)).toContain(node.id);
  });

  it("initSchema 会修复历史遗留的孤儿节点", async () => {
    const repos = await createTestDb();
    await repos.backend.execute("PRAGMA foreign_keys = OFF");
    const tree = await repos.trees.create("树A");
    const node = await repos.nodes.createNode({ question: "孤儿", treeId: tree.id });
    // 制造孤儿：tree_id 指向不存在的树
    await repos.backend.execute(`UPDATE nodes SET tree_id = 'ghost-tree' WHERE id = ?`, [
      node.id,
    ]);
    // 重新执行建表/迁移（应用每次启动都会跑）
    await initSchema(repos.backend);
    // 修复后 tree_id 必须指向一棵真实存在的树（不再是幽灵树）
    const fixed = await repos.nodes.getNode(node.id);
    const treeIds = (await repos.trees.list()).map((t) => t.id);
    expect(fixed?.treeId).toBeTruthy();
    expect(treeIds).toContain(fixed?.treeId);
  });

  it("同一节点重复收藏不应产生重复记录", async () => {
    const repos = await createTestDb();
    const node = await repos.nodes.createNode({ question: "测试" });

    // 重复调用 add（如数据不同步时再次收藏）
    await repos.favorites.add(node.id);
    await repos.favorites.add(node.id);

    const favs = await repos.favorites.getAll();
    expect(favs).toHaveLength(1);
  });

  it("分支节点应归属父节点所在树（tree_id 非空，树状图可见）", async () => {
    const repos = await createTestDb();
    const treeA = await repos.trees.create("树A");
    const treeB = await repos.trees.create("树B");
    const service = new TreeService(repos.backend, repos.nodes, repos.sessions);

    // 树A下建根，再创建分支（模拟 chatStore.createBranch 调用契约）
    const root = await repos.nodes.createNode({ question: "根", treeId: treeA.id });
    const { node: branch } = await service.createBranch(root.id, {
      name: "子分支",
      treeId: treeA.id,
    });
    const { node: branch2 } = await service.createBranch(root.id, {
      name: "漏传treeId的分支（应继承父节点树）",
    });

    expect((await repos.nodes.getNode(branch.id))?.treeId).toBe(treeA.id);
    // 即使调用方漏传 treeId，也应继承父节点的树
    expect((await repos.nodes.getNode(branch2.id))?.treeId).toBe(treeA.id);

    // 树A的图数据应包含分支节点；树B不应包含
    const nodesInA = await repos.nodes.getAllActive(treeA.id);
    expect(nodesInA.map((n) => n.id)).toContain(branch.id);
    expect(nodesInA.map((n) => n.id)).toContain(branch2.id);
    const nodesInB = await repos.nodes.getAllActive(treeB.id);
    expect(nodesInB.map((n) => n.id)).not.toContain(branch.id);
  });

  it("合并节点应归属父节点所在树", async () => {
    const repos = await createTestDb();
    const treeA = await repos.trees.create("树A");
    const service = new TreeService(repos.backend, repos.nodes, repos.sessions);

    const n1 = await repos.nodes.createNode({ question: "1", treeId: treeA.id });
    const n2 = await repos.nodes.createNode({ question: "2", treeId: treeA.id });
    const { node: merged } = await service.createMerge([n1.id, n2.id], {});

    expect((await repos.nodes.getNode(merged.id))?.treeId).toBe(treeA.id);
    expect(
      (await repos.nodes.getAllActive(treeA.id)).map((n) => n.id)
    ).toContain(merged.id);
  });

  it("getMergeContextPath 每条父链各取最近 N 条（不被全局截断成单链）", async () => {
    const repos = await createTestDb();
    const service = new TreeService(repos.backend, repos.nodes, repos.sessions);

    // 两条链各 3 轮（消息超过 N）
    const root = await repos.nodes.createNode({ question: "根问题", answer: "根回答" });
    const a = await service.addChild(root.id, { question: "A问题", answer: "A回答" });
    const a1 = await service.addChild(a.node.id, { question: "A1问题", answer: "A1回答" });
    const a2 = await service.addChild(a1.node.id, { question: "A2问题", answer: "A2回答" });
    const b = await service.addChild(root.id, { question: "B问题", answer: "B回答" });
    const b1 = await service.addChild(b.node.id, { question: "B1问题", answer: "B1回答" });
    const b2 = await service.addChild(b1.node.id, { question: "B2问题", answer: "B2回答" });
    const { node: m } = await service.createMerge([a2.node.id, b2.node.id], {});

    const ctx = await service.getMergeContextPath(m.id, 2);
    const contents = ctx.map((c) => c.content);

    // 两条链的最近 2 条都在（A2/B2 是各自的最近节点）
    expect(contents).toContain("A2问题");
    expect(contents).toContain("B2问题");
    // 更早的链消息被每链截断（A/B 不在最近 2 条内）
    expect(contents).not.toContain("A问题");
    expect(contents).not.toContain("B问题");
    // 合并节点自身消息在列
    expect(contents.length).toBeGreaterThan(0);
  });

  it("分支继承设置沿父链持续生效（子节点仍用分支会话的继承数）", async () => {
    const repos = await createTestDb();
    const service = new TreeService(repos.backend, repos.nodes, repos.sessions);

    const root = await repos.nodes.createNode({ question: "根" });
    // 全部继承分支（inheritCount = -1）
    const { node: branch } = await service.createBranch(root.id, {
      inheritMode: "all",
      inheritCount: -1,
    });
    // 分支内继续对话
    const child = await service.addChild(branch.id, { question: "子" });

    // 分支起点的子节点应仍能找到该分支会话（全部继承）
    const sess = await service.getSessionForNode(child.node.id);
    expect(sess?.startNodeId).toBe(branch.id);
    expect(sess?.inheritCount).toBe(-1);

    // 分支外（根）无会话
    expect(await service.getSessionForNode(root.id)).toBeNull();
  });

  it("getAncestors 返回合并节点的所有父链祖先（多父展开）", async () => {
    const repos = await createTestDb();
    const service = new TreeService(repos.backend, repos.nodes, repos.sessions);

    const root = await repos.nodes.createNode({ question: "根" });
    const a = await service.addChild(root.id, { question: "A" });
    const a1 = await service.addChild(a.node.id, { question: "A1" });
    const b = await service.addChild(root.id, { question: "B" });
    const b1 = await service.addChild(b.node.id, { question: "B1" });
    const { node: m } = await service.createMerge([a1.node.id, b1.node.id], {});

    const ancestors = await repos.nodes.getAncestors(m.id);
    const ids = ancestors.map((n) => n.id);
    expect(ids).toEqual(
      expect.arrayContaining([root.id, a.node.id, a1.node.id, b.node.id, b1.node.id])
    );
    // 不含自身
    expect(ids).not.toContain(m.id);
  });

  it("合并节点的上下文应综合所有父链消息（去重+按时间排序）", async () => {
    const repos = await createTestDb();
    const service = new TreeService(repos.backend, repos.nodes, repos.sessions);

    const root = await repos.nodes.createNode({ question: "根问题", answer: "根回答" });
    const a = await service.addChild(root.id, { question: "A问题", answer: "A回答" });
    const a1 = await service.addChild(a.node.id, { question: "A1问题", answer: "A1回答" });
    const b = await service.addChild(root.id, { question: "B问题", answer: "B回答" });
    const b1 = await service.addChild(b.node.id, { question: "B1问题", answer: "B1回答" });
    const { node: m } = await service.createMerge([a1.node.id, b1.node.id], {});

    const ctx = await service.getContextPath(m.id);
    const contents = ctx.map((c) => c.content);

    // 两条父链 + 根（共享，去重后一次）全部包含
    expect(contents).toContain("根问题");
    expect(contents).toContain("A问题");
    expect(contents).toContain("A1问题");
    expect(contents).toContain("B问题");
    expect(contents).toContain("B1问题");
    // 共享祖先只出现一次
    expect(contents.filter((c) => c === "根问题")).toHaveLength(1);
    // 顺序按创建时间（根在前）
    expect(contents[0]).toBe("根问题");
    // 普通分支节点（非合并）上下文不变：仅主链
    const ctxA = await service.getContextPath(a1.node.id);
    expect(ctxA.map((c) => c.content)).not.toContain("B问题");
  });
});
