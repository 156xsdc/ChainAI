# 开发与发布注意事项

记录环境要求、平台差异、CI 与数据迁移里容易踩的坑。改代码/发版前建议扫一眼。

---

## 1. 环境要求

| 依赖 | 版本要求 | 说明 |
|---|---|---|
| Node.js | **≥ 22** | `better-sqlite3@13` 声明 `engines.node >= 22`；Node 20 下原生模块加载失败（CI 踩过） |
| Rust | stable | Tauri 2 需要 |
| Xcode Command Line Tools | — | macOS 构建需要链接器；**不需要完整 Xcode** |
| Visual Studio（Windows，可选） | C++ 工作负载 | 只有在本机跑 `npm test` 时才需要（见 §3） |

> 仓库 `package.json` 已声明 `engines`，版本不匹配时 npm 会给出 EBADENGINE 警告。

### macOS 构建的 SDK 坑

若出现 `ld: unknown architecture` / `tapi error: malformed file`，通常是 Command Line Tools 的 SDK
与链接器版本不匹配（常见于机器上残留了 macOS beta 的 SDK）。可临时指定 SDK：

```bash
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk \
APPLE_SIGNING_IDENTITY="-" \
npm run tauri build -- --bundles app,dmg
```

两个参数都不能省：

- `SDKROOT`：绕开不兼容的 SDK
- `APPLE_SIGNING_IDENTITY="-"`：强制 ad-hoc 签名。**不设的话 Tauri 会跳过签名**，产物在 Apple Silicon 上会提示"已损坏"

---

## 2. 平台差异（为什么不需要为平台维护分支）

平台差异全部用代码内的条件表达，只有这几处：

| 差异 | 位置 | 处理方式 |
|---|---|---|
| 窗口外观 | `src-tauri/tauri.macos.conf.json` | macOS 用 `titleBarStyle: Overlay` + 原生交通灯；Windows 用共享 conf（`decorations: false` + 自绘标题栏） |
| 标题栏按钮 | `components/layout/TitleBar.tsx` | 用 `navigator.userAgent` 判断 |
| 数据目录 | `src-tauri/src/lib.rs` 的 `app_data_dir` | 所有平台统一 `app_config_dir` |
| 路径分隔符 | `core/io/appPaths.ts` 的 `joinPath` | 运行时按平台选 `/` 或 `\` |
| 打包格式 | `.github/workflows/release.yml` | macOS `--bundles app,dmg`；Windows 默认 `nsis` |
| macOS 专有 API | `src-tauri/src/lib.rs` | `RunEvent::Reopen` 必须用 `#[cfg(target_os = "macos")]` 包住，否则 Windows/Linux 编译失败（E0599） |

**分支策略**：`main` 是唯一主干；日常改动走 `feat/*` / `fix/*` 短命分支，合完即删。
不要为某个平台维护长期分支 —— 每次跨平台改动都要合并 N 次，代价远大于写几个 `cfg`。

---

## 3. CI 说明

两条流水线：

| 文件 | 触发 | 内容 |
|---|---|---|
| `.github/workflows/ci.yml` | 推 main / PR | ubuntu：`npm ci` + `tsc` + `vitest` |
| `.github/workflows/release.yml` | 推 `v*` tag / 手动 | macOS + Windows 双矩阵，构建并上传到同一个草稿 Release |

### 关键约束（都是踩坑换来的）

1. **Node 22**：CI 与本地一致；Node 20 下 `better-sqlite3` 加载失败。
2. **Windows 不跑测试**：
   - `better-sqlite3` 在 Node 22 下没有预编译包时会退化成 node-gyp 源码编译
   - `windows-latest` 没有 MSVC → `gyp ERR! find VS ... "Desktop development with C++" workload`
   - 处理：Windows 用 `npm ci --ignore-scripts`（跳过原生模块），只跑 `tsc`；**测试由 macOS / ubuntu 覆盖**
3. **macOS 必须 ad-hoc 签名**（`APPLE_SIGNING_IDENTITY: "-"`），否则产物损坏。
4. **版本一致性校验**：构建前比对 `tag` 与 `tauri.conf.json` 的 version，不一致直接失败。
   手动触发（`workflow_dispatch`）时跳过该校验。
5. **Release 写权限**：workflow 里声明了 `permissions: contents: write`，但仓库
   **Settings → Actions → General → Workflow permissions 也必须是 "Read and write"**，否则上传 403。
6. **失败自诊断**：公开仓库读不到 job 日志（需 admin），所以失败步骤会把 `node/npm` 版本与日志尾部
   打成 `::error::`，可以通过 check-run annotations 接口读到真正的报错。

### 发布流程

```bash
npm run bump 0.1.1              # 同步 5 处版本号（package.json / lock / tauri.conf / Cargo.toml / Cargo.lock）
git add -A && git commit -m "chore(release): 0.1.1"
git tag v0.1.1 && git push origin main --tags
```

- **tag 只从 main 打**，永远不在分支上发 release
- 需要重跑发布：先删除远端 tag（`git push origin --delete v0.1.1`），再在新 commit 上重建并推送
- Release 默认是**草稿**，检查附件（`.dmg` + `-setup.exe`）后手动 Publish
- 应用内「检查更新」只与「带本平台安装包」的版本比较，两个平台的包挂在同一个 release 上即可

---

## 4. 数据与迁移

### 位置（所有平台统一 `app_config_dir`）

| 平台 | 路径 |
|---|---|
| macOS | `~/Library/Application Support/com.16576.chainai/` |
| Windows | `%APPDATA%\com.16576.chainai\` |
| 开发模式 | 同上（与安装版共用，方便复现问题） |

目录内容：`chainai.db`、`attachments/`（资料原文件）、`notes/`（便签 Markdown）、`backups/`（自动备份）、
`chainai-error.log`、`legacy-db-backup/`（历史迁移留档）。

**不要**把数据放进 `.app` 包内或安装目录：卸载/清理会一起删掉。

### 三类一次性迁移（都幂等，旧文件一律保留）

| 迁移 | 触发 | 说明 |
|---|---|---|
| `migrate_legacy_dbs` | 每次启动 | 收敛早期「文件名带反斜杠」的散落数据库（路径 bug 的产物），挑主库最大的，原件备份 |
| `migrateLegacyDb` | 每次启动 | 旧 AppData 位置 → 当前数据目录（早期 Windows 场景） |
| `migrate_from_install_dir` | Windows 启动 | 安装目录（旧布局）→ `%APPDATA%`；按数据量判断，目标库更大时跳过；覆盖前备份为 `chainai.db.before-install-*` |

**WAL 铁律**：迁移时**只拷主库，绝不单独拷 `-wal` / `-shm`**。WAL 与具体库文件绑定，裸拷会被当成
新库的提交帧，SQLite 会判定 `database disk image is malformed`（2026-09 出过事故）。

迁移后还要改写库里记录的绝对路径：`notes.file_path`、`documents.file_path`（见 `rewriteStoredPaths`）。

---

## 5. 已知限制

| 项 | 说明 |
|---|---|
| macOS 架构 | 只出 Apple Silicon（arm64）。要给 Intel Mac 用需加 `--target x86_64-apple-darwin` 或 `universal-apple-darwin` 矩阵项（构建时间翻倍） |
| 公证 | macOS 未做 Apple 公证，首次打开需右键 → 打开 |
| Windows 签名 | 未做代码签名，安装时 SmartScreen 提示"未知发布者"，需点"仍要运行" |
| PDF | 只支持有文字层的 PDF；扫描件需自行 OCR 后再导入 |
| 图片 | 取决于所选模型是否支持视觉；Ollama 暂不支持图片输入（会明确报错） |
| 上下文压缩 | 摘要由主模型生成，历史很长时首字会变慢；可在设置里关闭压缩 |

---

## 6. 历史：版本号曾经双线并行

`0.0.13` ～ `0.0.16` 期间，macOS 与 Windows 各有一条开发线，**同一个版本号下内容不同**，
且各自发布过独立 release（`0.0.15`、`0.0.16`、`0.0.16-mac`）。

从 **0.1.0** 起统一：单一主干、单一版本号、一个 release 两个平台产物。
`0.0.18` ～ `0.0.21` 是本地构建、从未发布，内容已并入 0.1.0。
