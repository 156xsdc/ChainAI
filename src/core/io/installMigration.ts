/**
 * 从「安装目录」迁移数据（Windows 历史布局 → 系统应用数据目录）
 *
 * 背景：Windows 以前把数据库放在 exe 同目录（数据随程序走），卸载或清理
 * 安装目录会把聊天记录一起删掉。现在统一到 `%APPDATA%\<identifier>\`：
 * 首次启动把旧库（只拷主库）、notes/、attachments/、backups/ 复制过来，
 * 旧文件保留不删。
 *
 * 复制完成后还要把库里记录的**绝对路径**改到新目录（便签、资料附件），
 * 否则删掉旧安装目录后这些内容会打不开。
 */
import { invoke } from "@tauri-apps/api/core";
import type { SqlBackend } from "../db/backend";

const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface InstallDirMigrationReport {
  /** 旧目录（可执行文件所在目录） */
  source: string;
  /** 新数据目录 */
  target: string;
  /** 是否真的发生了迁移 */
  migrated: boolean;
  /** 复制过去的文件（绝对路径） */
  copied: string[];
  /** 跳过原因 */
  skipped?: string | null;
  /** 旧库里未合并的 WAL 字节数（>0 表示可能有少量最新写入没被迁走） */
  sourceWalBytes?: number;
}

/** 最近一次迁移结果（供启动提示使用，避免重复读） */
let lastReport: InstallDirMigrationReport | null = null;

export function getLastInstallMigration(): InstallDirMigrationReport | null {
  return lastReport;
}

/** 执行一次迁移（幂等；非 Tauri 环境返回 null） */
export async function migrateFromInstallDir(
  target: string
): Promise<InstallDirMigrationReport | null> {
  if (!inTauri) return null;
  try {
    lastReport = await invoke<InstallDirMigrationReport>(
      "migrate_from_install_dir",
      { target }
    );
    return lastReport;
  } catch {
    return null;
  }
}

/**
 * 把 notes / documents 里记录的旧绝对路径前缀替换为新目录。
 * 老库可能没有 documents 表 → 单条失败忽略。
 */
export async function rewriteStoredPaths(
  db: SqlBackend,
  from: string,
  to: string
): Promise<void> {
  if (!from || !to || from === to) return;
  const targets = [
    `UPDATE notes SET file_path = REPLACE(file_path, ?, ?) WHERE instr(file_path, ?) = 1`,
    `UPDATE documents SET file_path = REPLACE(file_path, ?, ?) WHERE instr(file_path, ?) = 1`,
  ];
  for (const sql of targets) {
    try {
      await db.execute(sql, [from, to, from]);
    } catch {
      // 表不存在（更老的库）：忽略
    }
  }
}
