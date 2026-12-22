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
2. **Windows 的 `npm ci` 不能装原生依赖，也不跑单测**（详见下面 §3.1）
   - 结果：Windows job = `npm ci --ignore-scripts` → `tsc` → `tauri build`；TS 单测由 macOS / ubuntu 覆盖
3. **macOS 必须 ad-hoc 签名**（`APPLE_SIGNING_IDENTITY: "-"`），否则产物损坏。
4. **版本一致性校验**：构建前比对 `tag` 与 `tauri.conf.json` 的 version，不一致直接失败。
   手动触发（`workflow_dispatch`）时跳过该校验。
5. **Release 写权限**：workflow 里声明了 `permissions: contents: write`，但仓库
   **Settings → Actions → General → Workflow permissions 也必须是 "Read and write"**，否则上传 403。
6. **失败自诊断**：公开仓库读不到 job 日志（需 admin），所以失败步骤会把 `node/npm` 版本与日志尾部
   打成 `::error::`，可以通过 check-run annotations 接口读到真正的报错。

### 3.1 Windows CI 构建的坑（完整记录）

**现象**：`Release` 工作流里 macOS 一路绿，Windows 卡在 `npm ci`，86 秒左右失败；
overall run 显示 failure，但 job 日志需要仓库 admin 才能下载，看不到具体原因。

**真实报错**（靠 §7.4 的 annotation 输出才读到）：

```
npm error gyp ERR! find VS https://github.com/nodejs/node-gyp#on-windows
npm error gyp ERR! find VS You need to install the latest version of Visual Studio
npm error gyp ERR! find VS including the "Desktop development with C++" workload.
npm error gyp ERR! not looking for VS2017 as it is only supported up to Node.js 21
npm ci failed :: v22.23.5 / 10.9.9
```

**根因链**：

1. `better-sqlite3@13` 声明 `engines.node >= 22`（CI 原来是 Node 20，先修成 22）
2. Node 22 下 `prebuild-install` 没拿到匹配的预编译包（win32-x64 / ABI 127）→ 退化为 `node-gyp rebuild`
3. `windows-latest` runner 上 node-gyp 找不到 MSVC（VS / C++ 工作负载）→ 编译失败
4. `npm ci` 失败 → 后面所有步骤跳过 → 整个 release 失败

**为什么可以跳过它**：`better-sqlite3` 是 **devDependency，只有 vitest 的测试后端用它**
（生产用 `tauri-plugin-sql`，Tauri 构建根本不加载它）。所以：

- Windows 跳过原生模块安装，**不影响打包**
- 代价只是"Windows 上不跑 TS 单测"；Rust 侧编译仍会被 `tauri-action` 覆盖
  （像 `RunEvent::Reopen` 这类 Windows 编译错误，依然会在构建阶段暴露）

**当前做法**（`release.yml`）：

```yaml
- name: Install deps
  shell: bash
  run: |
    set -o pipefail
    node -v; npm -v
    if [ "$RUNNER_OS" = "Windows" ]; then
      npm ci --ignore-scripts --no-audit --no-fund     # 跳过原生模块
    else
      npm ci --no-audit --no-fund
    fi 2>&1 | tee npm-ci.log || {
      echo "::error title=npm ci failed::$(node -v) / $(npm -v)"
      tail -n 25 npm-ci.log | while IFS= read -r line; do echo "::error::$line"; done
      exit 1
    }

- name: Typecheck & test (macOS / Linux)
  if: runner.os != 'Windows'
  run: npx tsc --noEmit && npm test

- name: Typecheck (Windows)
  if: runner.os == 'Windows'
  run: npx tsc --noEmit
```

**如果想在 Windows 上跑单测**（备选，未采用）：

- 在 job 里装 C++ 工具链后再 `npm ci`（如 `ilammy/msvc-dev-cmd`，前提是镜像里有 VS），构建时间会明显变长
- 或者给 Windows 单独装 `windows-latest` 之外的镜像 / self-hosted runner
- 或者把测试后端换成纯 JS/WASM 的 sqlite（改动大，没必要）

**判读技巧**：Windows 的 `npm ci` **耗时**也能提示方向 ——
正常下载约 20s；80s 以上失败基本是"在编译原生模块"。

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

---

## 7. 维护操作手册

### 7.1 修改已发布 Release 的正文

两种方式，按有没有 `gh` CLI 选：

```bash
# 方式 A（推荐）：gh CLI，已登录即可
gh release edit v0.1.0 --notes-file notes.md

# 方式 B：REST API（PATCH 正文；正文是纯文本，Markdown 会原样渲染）
#   需要 token：环境变量 GITHUB_TOKEN，或复用本机 git 凭据
curl -X PATCH \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/156xsdc/ChainAI/releases/<release_id> \
  -d "$(jq -Rn --rawfile b notes.md '{body:$b}')"
```

- `release_id` 用 `GET /releases/tags/v0.1.0` 拿；**草稿** release 用这个接口需要授权，未授权返回 404
- 本机没有 `gh` 时，可以从 git 凭据助手取 token：
  `printf "protocol=https\nhost=github.com\n\n" | git credential fill`
  ⚠️ **不要把 token 打印到终端/日志**（用 `sed 's/password=.*/password=***/'` 之类遮蔽）
- 给旧 release 加提示时**保留原文、在前面插入**，并做成幂等（`body.startsWith(前缀)` 就跳过）

### 7.2 归档 / 删除旧分支

分支上的提交**如果没合入 main**，直接删会永久丢历史。正确顺序：

```bash
git fetch origin <旧分支>
# 1) 先打 tag 保住可达性（tag 名建议带语义，如 legacy/windows-0.0.16）
git tag -a legacy/windows-0.0.16 -m "留档说明" origin/<旧分支>
git push origin legacy/windows-0.0.16
# 2) 再删分支（远端 + 本地）
git push origin --delete <旧分支>
git branch -D <旧分支>        # 本地有的话
```

### 7.3 重新触发发布

**同一个 tag 重复 push 不会触发 workflow**。要重发必须：

```bash
git push origin --delete v0.1.0
git tag -d v0.1.0
git tag -a v0.1.0 -m "..." <新的 commit>
git push origin v0.1.0
```

tag 指向的 commit 必须满足 `tauri.conf.json` 的 version == tag（CI 会校验）。

### 7.4 在没有 admin 权限时看 CI 报错

公开仓库的 job 日志需要 admin 才能下载（`403`）。替代手段：

1. **check-run annotations**（公开可读）—— 我们让失败步骤把关键日志以 `::error::` 输出，
   `GET /repos/{owner}/{repo}/check-runs/{id}/annotations` 就能看到真实报错
2. **步骤耗时**——`GET /repos/{owner}/{repo}/actions/runs/{id}/jobs`，哪一步失败、耗时多少一目了然
   （例如 `npm ci` 86s 失败 ≈ 原生模块编译失败；23s 成功 ≈ 正常下载）

---

## 8. 踩坑清单（症状 → 原因 → 处理）

### 构建 / 环境

| 症状 | 原因 | 处理 |
|---|---|---|
| `ld: unknown architecture` / `tapi error: malformed file` | CLT 的 SDK 与链接器版本不匹配（常见于残留的 beta SDK） | 构建时指定 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX<ver>.sdk` |
| 产物双击提示「已损坏」 | Tauri 找不到签名身份会**跳过 codesign**，linker 的临时签名随即失效 | 显式 `APPLE_SIGNING_IDENTITY="-"`（ad-hoc） |
| CI `Test` 失败、`Typecheck` 通过 | 依赖要求 Node ≥22，CI 用 20 → 原生模块加载失败 | 工作流 `node-version: 22`；`package.json` 声明 `engines` |
| Windows `npm ci` 失败：`gyp ERR! find VS ... Desktop development with C++` | `better-sqlite3` 无预编译包时退化为源码编译，runner 无 MSVC | Windows：`npm ci --ignore-scripts`（跳过原生模块）+ 只跑 `tsc`；测试交给 macOS/ubuntu |
| `bump` 在 Windows 上漏改 `Cargo.lock` | Windows 检出的 `Cargo.lock` 是 CRLF，正则只认 `\n` | 正则用 `\r?\n` |
| `package-lock` 被整文件重写（满屏 diff） | `JSON.stringify` 输出 LF，原文件可能是 CRLF | 目前仓库行尾设置正常；若出现，按原文件行尾回写 |

### 运行时 / 代码

| 症状 | 原因 | 处理 |
|---|---|---|
| Windows/Linux 编译失败：`no variant Reopen` | `RunEvent::Reopen` 是 macOS 专有变体 | 用 `#[cfg(target_os = "macos")]` 包住；非 macOS 分支显式忽略参数 |
| 导入 PDF/图片时文件名变成整条路径 | `path.split("/")` 在 Windows 反斜杠路径上取不到文件名 | `split(/[\\/]/)` |
| Windows 上便签分类「项目A」变「项目a」 | 用归一化（小写）后的路径做展示 | 展示用 `unifySlashes`，比较才用 `normalizePath`（小写） |
| 点按钮没反应（复制提问） | `const handler` 定义在 `if (role === "user") return ...` 之后 → TDZ 报错 | handler 定义放在所有早退分支之前 |
| 下拉菜单点第二次还是展开 | 「点外部关闭」的 ref 挂在菜单上，点按钮被判为外部点击，close 与 toggle 互相打断 | ref 挂到**包含按钮 + 菜单**的容器 |
| 引用后模型答非所问、回答重复出现两次 | 把被引用节点的「问题 + 回答」整段搬到对话末尾，破坏了时间顺序 | 命中上下文时**就地标记** `⟦引用开始⟧…⟦引用结束⟧` + 段落位置；未命中才补出处 |
| 改了「最大 Token」但预检永远 8000 | 「最大 Token」是 `maxTokens`（输出上限），预检读的是 `ai.contextLimit` | 新增 `ProviderConfig.contextLimit`；解析顺序 配置 → 自动学习 → 8000 |
| 长对话首字很慢 | 每轮都为同一段历史重新生成摘要 | 设置里可关闭压缩；根治需「滚动摘要 + 缓存」（未做） |
| 引用「不按原位置」、回答被重复贴一遍 | 拖选的是渲染后的纯文本，节点存的是原始 Markdown，`indexOf` 匹配失败 | `normalizeForMatch` 归一后定位；`locateQuote` 三级（原文精确 → 段落 → 跨段前缀） |
| 合并后模型只看到问题、没有回答 | `getMergeContextPath` 跨链去重只按 `nodeId`，同一节点的「回答」被当重复跳过 | 按「节点+角色」去重（共享祖先仍只出现一次） |
| Anthropic 400 `first message must use the "user" role` | 按条数截断后首条可能正好是 assistant | 丢弃开头的孤立回答；若因此为空，补回当前问题 |
| 合并对话框的继承条数一直是 10 | 初值写死，没读树策略 | 打开时按当前树策略预填 |

### 数据 / 迁移

| 症状 | 原因 | 处理 |
|---|---|---|
| 升级/重装后「聊天记录没了」 | `joinPath` 把所有平台都拼 `\`，macOS 上绝对路径变相对路径 → 每个启动位置一个独立库 | 路径平台化 + 数据目录统一到 `app_config_dir` + 启动时收敛历史脏库 |
| 数据库 `malformed` | 把别的库的 `-wal`/`-shm` 拷到目标库旁边 | **只拷主库**，WAL 永不单独拷贝 |
| Windows 升级后看不到安装目录里的数据 | 目标已有 dev 库（小）时「存在即跳过」 | 按数据量判断：目标更大才跳过；否则备份后覆盖（`chainai.db.before-install-*`） |
| 删树后从回收站恢复「哪里都看不到」 | 节点 `tree_id` 指向已删除的树（SQLite 默认不启用外键，级联从未生效） | 删树时记录原树 id/名字；恢复按原名重建；启动时修复历史孤儿 |
| 便签目录有 `.md` 但面板看不到 | 列表读的是 DB 记录，文件只是正文 | 设置 → 便签存储 →「修复便签索引」 |

### CI / 发布

| 症状 | 原因 | 处理 |
|---|---|---|
| 公开仓库看不到 job 日志（403） | 下载日志需要 admin | 失败步骤输出 `::error::`，读 check-run annotations |
| Release 上传 403 | `GITHUB_TOKEN` 默认只读 | workflow 声明 `permissions: contents: write`，且仓库 Settings → Actions 设为 Read and write |
| 手动触发时版本校验必挂 | `workflow_dispatch` 的 `github.ref_name` 是分支名 | 校验步骤加 `if: startsWith(github.ref, 'refs/tags/')` |
| macOS 构建在 CI 失败 | 项目默认 `bundle.targets` 是 Windows 的 `nsis` | macOS 用 `--bundles app,dmg` |

---

## 9. 只留 Windows 开发 + CI 出 macOS 包（推荐工作方式）

Tauri **不支持从 Windows 交叉编译 macOS 安装包**（链接、签名、dmg 打包都需要 macOS 工具链）。
但也不需要一台 Mac —— CI 的 `macos-latest` runner 就是那台"Mac"：

| 做什么 | 在哪做 |
|---|---|
| 写代码、跑测试、调 UI | Windows（`npm run tauri dev` / `npm test`） |
| 出 Windows 安装包 | Windows 本机 `npm run tauri build`，或等 CI |
| 出 macOS 安装包 | GitHub Actions：推 `v*` tag → 双矩阵 → 草稿 Release 里的 `.dmg` |

> 本地 mac 工程可以删掉（git 里有全部历史，随时可 clone）；**删之前确认 `git status` 干净**。
> 注意区分：项目目录可删；`~/Library/Application Support/com.16576.chainai/` 与 `/Applications/tongtu.app`
> 是应用数据/安装体，删了软件和数据就没了。

### 还需要在本机 Mac 构建时（旁路）

```bash
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk \
APPLE_SIGNING_IDENTITY="-" \
npm run tauri build -- --bundles app,dmg
# 安装（旧版先挪走备份）
mv /Applications/tongtu.app /tmp/tongtu-old.app
ditto src-tauri/target/release/bundle/macos/tongtu.app /Applications/tongtu.app
```

- 两个环境变量都不能省（见 §1 / §8）
- Windows 机器上跑测试需要 MSVC（`better-sqlite3` 原生编译），macOS 专用变量在 Windows 上不需要

### 网络与凭据（本机注意）

- git push 走 HTTPS，凭据在 macOS keychain；GitHub API 写操作可用
  `printf "protocol=https\nhost=github.com\n\n" | git credential fill` 取 token（**勿打印**）
- 网络偶发超时：重试，或加 `-c http.version=HTTP/1.1`

### mac 专属改动怎么验证

标题栏、Dock `Reopen`、窗口 Overlay 这类 macOS 专属逻辑，在 Windows 上只能靠类型检查与 CI 产物验证：

1. 推 tag → 等草稿 Release → 下载 dmg 实测（约 5–8 分钟）
2. 或临时加一个 PR 触发的"只构建不上传"任务（可选，目前没有）

### 关键设计速查

- 数据目录：统一 `app_config_dir`（macOS `~/Library/Application Support/com.16576.chainai/`，Windows `%APPDATA%\com.16576.chainai\`）
- 迁移：只拷主库，永不单独拷 `-wal/-shm`；三类迁移都幂等、原件保留
- 上下文：`core/context/` 的 plan/materialize（预算驱动压缩）+ policy（分支>树>全局）+ outgoing（发送/重生成/预检同一流水线）
- 引用：命中上下文时**就地标记** `⟦引用开始⟧…⟦引用结束⟧` + 「第 N/M 段」（Markdown 归一后定位）
- 合并：多父 DAG，每链最近 N 条、按「节点+角色」去重、按时间排序
- 上下文窗口：`ProviderConfig.contextLimit` → 全局自动学习值 → 8000
- AI：多提供商适配 + `core/ai/multimodal.ts`（图片）
