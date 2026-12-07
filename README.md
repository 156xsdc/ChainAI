# 通途（ChainAI）

> 学海无涯，大道通途 —— 树状对话 AI 桌面应用

把「一问一答」组织成一棵**对话树**：任意节点可以**分叉**出多条分支、从**新开始**、或**综合合并**多条父链。每次对话都沉淀为结构化知识树，而不是一条滚不到头的聊天记录。

## ✨ 功能特性

**树状对话**

- 节点 = 一问一答；分支 = 新会话（可继承全部 / 最近 N 条 / 不继承上下文）；合并 = 多父节点（DAG）
- **分支自动命名**：分支里的第一个问题自动成为分支名
- **修改提问重生成**：对话末尾的提问可双击改写并重新生成，旧回答自动保留为历史版本，可与新答案来回切换
- **重新生成与版本历史**：同一回答保留多版本，随时切换

**多棵树**

- 每棵树是一个独立对话项目；**批量管理**（多选 / 归类 / 取消分类 / 批量删除）
- **树自动命名**：新建树若仍是「默认树 / 新树」，发出第一条消息后自动用其前 20 字命名；树名重复自动加序号
- 切树菜单按分类分组、可折叠；切换后树状图自动聚焦到新树

**树状图**

- Git 风格确定性布局、节点分组（虚线框）、拖拽合并、全屏、PNG 导出

**AI 与多模态**

- OpenAI 兼容（DeepSeek / Kimi / 智谱等）、Anthropic Claude、Ollama 本地；多套配置、流式输出、连接测试
- **图片输入**：资料库里导入图片，随当前提问发送给视觉模型（自动压缩到长边 1568px）
- **上下文窗口**可按模型配置，超限预检据此判断

**资料库（树级）**

- **PDF**：导入后提取文字（只支持有文字层的 PDF，扫描件需自行 OCR），可按页选择（`1-5` / `3` / `1,3,5`）随对话注入
- **图片**：见上；原文件复制到数据目录 `attachments/`，原文件删除也不影响
- 资料占用计入 token 预算，超限时与普通对话一样会提示 / 自动建分支

**智能上下文**

- 时间权重压缩（可按需关闭）：越久远的历史摘要越短，预算驱动、可复现
- 发送前 token 预检与实际发送同一口径，避免误判
- **引用**：选中回答片段提问时，在原文中就地标出 `⟦引用开始⟧…⟦引用结束⟧` 并附「第 N/M 段、约 X%」位置

**其他**

- 便签板（Markdown 文件 + 目录树 + 颜色标签）、收藏分组
- **修复便签索引**：目录里有 `.md` 但面板看不到时，一键补建缺失的记录（不删除任何文件）
- 全局搜索、专注模式、系统托盘、原生快捷键与右键菜单
- 代码块右上角悬浮复制按钮；回答/提问一键复制
- **检查更新**：基于 GitHub Releases，按平台挑安装包（macOS dmg / Windows setup.exe）
- **数据安全**：JSON 全量备份（手动 / 自动）、Markdown 导入导出、回收站、不活跃分支自动清理
- **DeepSeek 导出导入**：导出包直接导入，一个会话一棵树、一问一答一个节点（只取当前分支路径）

## 🧰 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面壳 | [Tauri 2](https://tauri.app)（Rust） |
| 前端 | React 19 · TypeScript · Vite 6 · Tailwind CSS 4 |
| 状态 | Zustand |
| 可视化 | @xyflow/react（树状图）· ECharts · Mermaid（懒加载） |
| 文档解析 | pdfjs-dist（PDF 文字层提取，WebView 内运行） |
| 存储 | SQLite（`tauri-plugin-sql`，测试用 better-sqlite3，共享 `SqlBackend` 抽象） |

## 🚀 快速开始

```bash
# 前置：Node 22+（better-sqlite3 v13 要求 ≥22）、Rust 工具链（https://tauri.app/start/prerequisites/）
npm install

# 开发模式（前端 + Tauri 壳）
npm run tauri dev

# 仅前端调试（数据库会提示需完整 Tauri 环境）
npm run dev

# 生产构建 —— 注意平台差异（项目默认 bundle 目标是 Windows 的 nsis）
npm run tauri build                      # Windows：生成 NSIS 安装包
npm run tauri build -- --bundles app,dmg # macOS：生成 .app 与 .dmg
```

> macOS 若遇到 `ld: unknown architecture` / `tapi error`，通常是 Command Line Tools 的 SDK 版本与链接器不匹配，可临时指定 SDK：
> `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk npm run tauri build -- --bundles app,dmg`

## 🧪 测试

```bash
npm test          # vitest 全量运行（241 个用例）
npm run build     # tsc 类型检查 + vite 生产构建
```

测试使用内存 SQLite（better-sqlite3），与生产共用同一套仓储层，无需 Tauri 环境。

## 📁 项目结构

```
src/
├── core/                    # 纯业务逻辑（不依赖 UI，可独立测试）
│   ├── ai/                  # 多提供商适配层 + 多模态消息映射 + 上下文窗口解析
│   ├── db/                  # SQLite：SqlBackend 抽象 + 仓库层 + schema + 迁移
│   ├── tree/                # TreeService：分支 / 新开始 / 合并 / 分支命名
│   ├── context/             # 上下文计划（plan/materialize）+ 策略解析 + 发送流水线
│   ├── documents/           # 资料上下文（页码范围、注入块、token 估算）
│   ├── pdf/                 # PDF 文字提取（pdfjs）+ 文本行整理
│   ├── images/              # 图片压缩与缩略图
│   ├── graph/               # 树状图布局算法（Git 风格）
│   ├── importExport/        # JSON 备份 / Markdown / DeepSeek 导出导入
│   ├── update/              # 检查更新（GitHub Releases）
│   ├── io/                  # 路径拼接（平台感知）、文件读写、剪贴板
│   ├── cleanup/             # 不活跃分支清理 + 回收站过期清理
│   ├── notes/               # 便签服务（Markdown 文件 + 元数据）
│   └── typing/              # 流式打字机效果
├── hooks/                   # useClickOutside / useImeComposition 等
├── store/                   # Zustand（chatStore 核心 / uiStore / graphStore / dialogStore）
├── components/
│   ├── chat/                # 消息流 / 输入卡片 / Markdown / 代码块 / ECharts / Mermaid
│   ├── graph/               # 树状图画布 / 节点 / 分组 / 树管理
│   ├── layout/              # 标题栏 / 侧栏 / 便签板 / 收藏夹
│   └── modals/              # 设置 / 搜索 / 分支 / 合并 / 资料库 / 树批量管理 / 回收站
└── main.tsx
```

## ⌨️ 全局快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+B` | 展开 / 收起树状图 |
| `Ctrl+N` | 新建便签 |
| `Ctrl+Shift+N` | 展开 / 收起右侧便签板 |
| `Ctrl+P` | 全局搜索 |
| `Ctrl+E` / `Ctrl+I` | 导出 / 导入 JSON 备份 |
| `Ctrl+Shift+F` / `Esc` | 树状图全屏 / 退出全屏 |

## 💾 数据存储

数据目录按平台决定（**绝不放 `.app` 包内**：包内是签名只读区，升级会整包替换）：

| 类型 | 路径（所有平台统一） |
| --- | --- |
| 数据目录 | macOS：`~/Library/Application Support/com.16576.chainai/`<br>Windows：`%APPDATA%\com.16576.chainai\` |
| 数据库 | `chainai.db` |
| 资料原文件 | `attachments/` |
| 便签（Markdown） | `notes/`（可在「设置 → 便签存储」自定义） |
| 自动备份（JSON） | `backups/` |
| 错误日志 | `chainai-error.log` |
| 历史迁移备份 | `legacy-db-backup/` |

- 开发模式与安装版使用同一个数据目录（`app_config_dir`）
- **Windows 历史布局迁移**：旧版把数据放在 exe 同目录，卸载/清理安装目录会连库一起删掉。现在首次启动会把 `chainai.db`（只拷主库）、`notes/`、`attachments/`、`backups/` 复制到 `%APPDATA%`，并把库里记录的绝对路径改到新目录；**旧目录文件保留不删**（确认无误后可手动清理）
- macOS 首次启动会自动把历史散落的数据库收敛到规范路径（原件留在 `legacy-db-backup/`，不删除）
- 设置 → 数据管理 → 「打开数据目录」可定位到该目录

## 🚢 分支与发布

- `main` 是唯一主干；日常改动走 `feat/*` / `fix/*` 短命分支，合完即删
- 平台差异只用代码内的条件判断表达（`#[cfg(target_os)]`、平台 `tauri.*.conf.json`、UA 判断），不为某个平台维护长期分支

```bash
# 1. 改版本号（会同步 package.json / package-lock / tauri.conf / Cargo.toml / Cargo.lock）
npm run bump 0.1.0

# 2. 提交并打 tag
git add -A && git commit -m "chore(release): 0.1.0"
git tag v0.1.0 && git push origin main --tags
```

打 tag 后 GitHub Actions（`.github/workflows/release.yml`）会在 macOS 与 Windows
上并行构建，把 `tongtu_<ver>_aarch64.dmg` 与 `tongtu_<ver>_x64-setup.exe`
挂到**同一个 Release**（草稿，检查后手动发布）。
推 PR / 推 main 会跑 `.github/workflows/ci.yml`（类型检查 + 测试）。

> 构建前请确认 `tauri.conf.json` 的版本与 tag 一致 —— CI 会校验，不一致直接失败。

## 📄 更多

- 版本历史见 [CHANGELOG.md](./CHANGELOG.md)
- 环境要求 / 平台差异 / CI 与发布 / 数据迁移注意事项见 [docs/development-notes.md](./docs/development-notes.md)
- 素材出处见 [CREDITS.md](./CREDITS.md)（应用图标：项目原创）
- 检查更新读取 GitHub Releases：`https://github.com/156xsdc/ChainAI/releases`

## 🤖 协作说明

本项目思路与需求由作者提供，整体实现由 AI 协作呈现。
