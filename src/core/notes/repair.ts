/**
 * 便签索引修复：目录里有 .md 文件、但数据库没有对应记录时，补建元数据
 *
 * 典型来源：
 * - 早期版本/手工复制导致文件在、记录不在（便签面板按 DB 列表展示 → 看不到）
 * - 从别的机器拷了 notes 目录过来
 * - 安装目录迁移时文件被复制、但记录里的路径没对上
 *
 * 只做「补建」，不删除、不改写已有记录；找不到文件的记录只统计不处理。
 */
import { invoke } from "@tauri-apps/api/core";
import { IS_WINDOWS } from "../io/appPaths";
import { listDir } from "../io/files";
import { getNotesDir } from "./noteService";
import type { AppRepositories } from "../db";

const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** 目录里发现的一个 markdown 文件 */
export interface NoteFileEntry {
  /** 绝对路径 */
  path: string;
  /** 相对便签根目录的分类（多级用 /，根目录为空串） */
  category: string;
  /** 文件名（含扩展名） */
  fileName: string;
}

export interface NoteRepairResult {
  notesDir: string;
  /** 扫描到的 .md 文件数 */
  scanned: number;
  /** 补建的记录数 */
  added: number;
  /** DB 里有记录、但文件已不存在的条数（仅统计） */
  missingFiles: number;
}

/** 只统一分隔符，保留大小写 —— 用于展示（分类名、路径回显） */
export function unifySlashes(path: string): string {
  return path.replace(/\\/g, "/");
}

/**
 * 路径归一化：统一分隔符；Windows 下忽略大小写（windows 参数便于测试）。
 * ⚠️ 只用于**比较**（去重 / 判断记录是否存在），不要用于展示 ——
 * 否则 Windows 上目录名会被小写化（"项目A" → "项目a"）。
 */
export function normalizePath(path: string, windows = IS_WINDOWS): string {
  const unified = unifySlashes(path);
  return windows ? unified.toLowerCase() : unified;
}

/** 相对便签根目录的分类名（多级路径用 / 连接） */
export function relativeCategory(
  filePath: string,
  rootDir: string,
  windows = IS_WINDOWS
): string {
  // 保留原始大小写：分类名要原样进库、原样显示（Windows 上不能被小写化）
  const file = unifySlashes(filePath);
  const root = unifySlashes(rootDir).replace(/\/+$/, "");
  // 前缀判断在 Windows 下忽略大小写（盘符/目录名大小写可能不一致）
  const fileKey = windows ? file.toLowerCase() : file;
  const rootKey = windows ? root.toLowerCase() : root;
  if (!fileKey.startsWith(`${rootKey}/`)) return "";
  const rel = file.slice(root.length + 1);
  const cut = rel.lastIndexOf("/");
  return cut <= 0 ? "" : rel.slice(0, cut);
}

/**
 * 从文件内容推标题：第一个非空行，去掉行首 # 与多余符号，截断 40 字
 * 没有内容时回退文件名（去掉扩展名）
 */
export function deriveNoteTitle(
  content: string,
  fileName: string,
  max = 40
): string {
  const line = (content ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  const cleaned = (line ?? "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*+]\s+/, "")
    .trim();
  const base = cleaned || fileName.replace(/\.md$/i, "");
  return base.length > max ? `${base.slice(0, max)}…` : base;
}

/** 从文件列表里挑出「DB 里没有记录」的那些（纯函数，便于测试） */
export function pickOrphanFiles(
  files: NoteFileEntry[],
  knownPaths: string[]
): NoteFileEntry[] {
  const known = new Set(knownPaths.map((p) => normalizePath(p)));
  return files.filter((f) => !known.has(normalizePath(f.path)));
}

/** 递归扫描目录里的 .md（跳过隐藏文件/目录，最多 6 层） */
async function walkMarkdown(
  rootDir: string,
  dir: string,
  depth = 0,
  out: NoteFileEntry[] = []
): Promise<NoteFileEntry[]> {
  if (depth > 6) return out;
  const entries = await listDir(dir);
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDir) {
      await walkMarkdown(rootDir, entry.path, depth + 1, out);
    } else if (/\.md$/i.test(entry.name)) {
      out.push({
        path: entry.path,
        category: relativeCategory(entry.path, rootDir),
        fileName: entry.name,
      });
    }
  }
  return out;
}

/** 扫描便签目录并补建缺失的元数据 */
export async function repairNoteIndex(
  repos: AppRepositories
): Promise<NoteRepairResult> {
  const notesDir = await getNotesDir(repos);
  const result: NoteRepairResult = {
    notesDir,
    scanned: 0,
    added: 0,
    missingFiles: 0,
  };
  if (!inTauri) return result;

  const files = await walkMarkdown(notesDir, notesDir);
  result.scanned = files.length;

  const existing = await repos.notes.listAll();
  const knownPaths = existing.map((n) => n.filePath);
  const orphans = pickOrphanFiles(files, knownPaths);

  for (const file of orphans) {
    let content = "";
    try {
      content = await invoke<string>("read_text_file", { path: file.path });
    } catch {
      // 读不了就只用文件名当标题，仍建记录（否则永远看不见）
    }
    await repos.notes.create({
      title: deriveNoteTitle(content, file.fileName),
      filePath: file.path,
      category: file.category,
      color: "#fafafa",
      nodeId: null,
      tags: [],
    });
    result.added++;
  }

  // 记录存在但文件缺失：只统计，不自动删（用户可能只是暂时移走了）
  const known = new Set(files.map((f) => normalizePath(f.path)));
  result.missingFiles = existing.filter(
    (n) => !known.has(normalizePath(n.filePath))
  ).length;

  return result;
}
