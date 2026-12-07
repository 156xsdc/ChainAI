#!/usr/bin/env node
/**
 * 统一改版本号（4 个文件 + Cargo.lock 里本包的那一条）
 *
 * 用法：
 *   npm run bump 0.1.0
 *   node scripts/bump-version.mjs 0.1.0
 *
 * 为什么需要它：版本号散落在 package.json / package-lock.json /
 * tauri.conf.json / Cargo.toml（以及 Cargo.lock 的本包条目），漏一处就会
 * 出现「应用显示 A 版、安装包是 B 版」，应用内「检查更新」也跟着错乱。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error("用法: npm run bump <版本号>，例如 npm run bump 0.1.0");
  process.exit(1);
}

const root = resolve(import.meta.dirname, "..");
const changed = [];

function editFile(relPath, mutate) {
  const path = resolve(root, relPath);
  const before = readFileSync(path, "utf8");
  const after = mutate(before);
  if (after !== before) {
    writeFileSync(path, after);
    changed.push(relPath);
  }
}

// 1) package.json
editFile("package.json", (s) =>
  s.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`)
);

// 2) package-lock.json（根对象与 packages[""] 两处）
editFile("package-lock.json", (s) => {
  const data = JSON.parse(s);
  const prev = data.version;
  if (prev === version && data.packages?.[""]?.version === version) return s;
  data.version = version;
  if (data.packages && data.packages[""]) data.packages[""].version = version;
  return `${JSON.stringify(data, null, 2)}\n`;
});

// 3) src-tauri/tauri.conf.json
editFile("src-tauri/tauri.conf.json", (s) =>
  s.replace(/("version":\s*")[^"]+(")/, `$1${version}$2`)
);

// 4) src-tauri/Cargo.toml（第一个 version = "x.y.z" 就是包版本）
editFile("src-tauri/Cargo.toml", (s) =>
  s.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`)
);

// 5) src-tauri/Cargo.lock（只改 name = "chainai" 那一段的 version）
editFile("src-tauri/Cargo.lock", (s) => {
  // 注意：Windows 检出后 Cargo.lock 是 CRLF，正则必须容忍 \r，否则会静默漏改
  const re = /(\[\[package\]\]\r?\nname = "chainai"\r?\nversion = ")[^"]+(")/;
  return s.replace(re, `$1${version}$2`);
});

if (changed.length === 0) {
  console.log(`版本已经是 ${version}，没有文件被修改。`);
} else {
  console.log(`已更新 ${changed.length} 个文件到 ${version}:`);
  for (const f of changed) console.log(`  - ${f}`);
  console.log("\n下一步：");
  console.log(`  git add -A && git commit -m "chore(release): ${version}"`);
  console.log(`  git tag v${version} && git push origin main --tags`);
}
