/**
 * 树仓库：多棵树（每个树是独立的对话项目）
 * 每棵树可设置普通对话的上下文策略（固定最近N条 / 全部 / 每轮全新）
 */
import type { SqlBackend } from "../backend";
import { newId, now } from "../util";
import { uniqueTreeName } from "../../tree/treeName";
import type { TreeInheritMode } from "../types";

export interface Tree {
  id: string;
  name: string;
  /** 普通对话上下文策略 */
  inheritMode: TreeInheritMode;
  inheritCount: number;
  createdAt: string;
}

export interface CreateTreeInput {
  name?: string;
  inheritMode?: TreeInheritMode;
  /** inheritMode=count 时的条数 */
  inheritCount?: number;
}

export class TreeRepository {
  constructor(private readonly db: SqlBackend) {}

  /** 兼容旧调用：trees.create("树名") 或 trees.create({ name, inheritMode, inheritCount }) */
  async create(input: string | CreateTreeInput = {}): Promise<Tree> {
    const opts: CreateTreeInput =
      typeof input === "string" ? { name: input } : input;
    const id = newId();
    const ts = now();
    const mode = opts.inheritMode ?? "count";
    const count = opts.inheritCount ?? (mode === "count" ? 5 : 0);
    // 重名追加序号：切换树菜单里不会出现两行一模一样（看起来像"被覆盖"）
    const existing = (await this.list()).map((t) => t.name);
    const name = uniqueTreeName(opts.name ?? "新树", existing);
    await this.db.execute(
      `INSERT INTO trees (id, name, inherit_mode, inherit_count, created_at) VALUES (?, ?, ?, ?, ?)`,
      [id, name, mode, count, ts]
    );
    return {
      id,
      name,
      inheritMode: mode,
      inheritCount: count,
      createdAt: ts,
    };
  }

  async list(): Promise<Tree[]> {
    const rows = await this.db.select<{
      id: string;
      name: string;
      inherit_mode: string;
      inherit_count: number;
      created_at: string;
    }>(`SELECT * FROM trees ORDER BY created_at ASC, rowid ASC`);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      inheritMode: (r.inherit_mode as TreeInheritMode) || "count",
      inheritCount: r.inherit_count ?? 5,
      createdAt: r.created_at,
    }));
  }

  async getById(id: string): Promise<Tree | null> {
    const rows = await this.db.select<{
      id: string;
      name: string;
      inherit_mode: string;
      inherit_count: number;
      created_at: string;
    }>(`SELECT * FROM trees WHERE id = ?`, [id]);
    return rows[0]
      ? {
          id: rows[0].id,
          name: rows[0].name,
          inheritMode: (rows[0].inherit_mode as TreeInheritMode) || "count",
          inheritCount: rows[0].inherit_count ?? 5,
          createdAt: rows[0].created_at,
        }
      : null;
  }

  async rename(id: string, name: string): Promise<void> {
    await this.db.execute(`UPDATE trees SET name = ? WHERE id = ?`, [name, id]);
  }

  /** 删除树（节点由调用方处理：软删除 + 回收站） */
  async remove(id: string): Promise<void> {
    await this.db.execute(`DELETE FROM trees WHERE id = ?`, [id]);
  }

  /**
   * 把某棵树的全部节点（含已软删除、在回收站里的）改挂到另一棵树上。
   * 删树时调用：SQLite 默认不启用外键，`nodes.tree_id` 的 ON DELETE CASCADE 不会生效，
   * 节点会变成"tree_id 指向不存在的树"的孤儿 —— 在树状图与切换树里都看不见，
   * 从回收站恢复后也一样看不见。
   */
  async rehomeNodes(fromTreeId: string, toTreeId: string): Promise<void> {
    if (fromTreeId === toTreeId) return;
    await this.db.execute(`UPDATE nodes SET tree_id = ? WHERE tree_id = ?`, [
      toTreeId,
      fromTreeId,
    ]);
  }

  /**
   * 修复历史遗留的孤儿节点（tree_id 指向已不存在的树）→ 挂到最早的那棵树上。
   * 返回修复的节点数（0 表示无需修复）。
   */
  async attachOrphanNodes(): Promise<number> {
    const first = await this.db.select<{ id: string }>(
      `SELECT id FROM trees ORDER BY created_at ASC, rowid ASC LIMIT 1`
    );
    const target = first[0]?.id;
    if (!target) return 0;
    const res = await this.db.execute(
      `UPDATE nodes SET tree_id = ?
       WHERE tree_id IS NOT NULL AND tree_id <> ''
         AND tree_id NOT IN (SELECT id FROM trees)`,
      [target]
    );
    return res.rowsAffected;
  }
}
