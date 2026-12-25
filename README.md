# 短视频采集助手

短视频采集助手是一款面向内容运营和自媒体人员的桌面工具，支持下载抖音、TikTok、小红书、微信视频号等公开短视频、采集抖音/小红书博主主页视频，并使用本地 SenseVoiceSmall 或豆包云端算力把视频语音批量转换为简体中文 TXT。

当前源码版本：`1.4.0`｜开源协议：[GNU GPL-3.0](./LICENSE)

> **直接下载使用**：普通用户无需配置开发环境，可直接前往本仓库 [**Releases 页面**](https://github.com/zbao31718-cyber/short-video-material-assistant/releases/latest) 下载已内置 FFmpeg、yt-dlp 与本地模型的最新 Windows 安装包。

## 界面预览

### 主工作台（视频下载 / 文案提取（均支持多链接批量）/ 博主主页批量 / 视频转文本）

![主工作台界面](./docs/screenshots/workbench.png)

### 统一设置中心（存储与素材库 / 平台授权 / 智能体接入 / 关于与更新）

![存储与素材库设置](./docs/screenshots/settings-library.png)

### 云端算力与时间轴文案设置

![云端算力设置弹窗](./docs/screenshots/cloud-asr-modal.png)

### 桌面智能体一键接入（Codex / Antigravity）

![桌面智能体接入弹窗](./docs/screenshots/agent-setup-modal.png)

### 检查更新与自动清理安装包

![检查更新弹窗](./docs/screenshots/update-modal.png)

## 主要功能

- 抖音、TikTok、小红书、微信视频号（需先在右上角「设置」→「平台授权」完成「视频号授权」登录腾讯元宝网页版）等分享链接的视频下载。
- **自定义素材库默认位置**：在「设置」→「存储与素材库」随时修改默认保存文件夹或恢复系统默认，写入权限自动校验、修改后立即生效无需重启、绝不删除或移动旧目录已有素材，外接磁盘断开时自动安全回退默认位置。
- 抖音/小红书博主主页作品读取、非视频过滤、标题预览和选择下载。
- 双任务下载队列、进度展示、暂停后续任务、继续和失败重试。
- 博主视频按博主名归档，文件名包含“第 N 条”发布顺序。
- 文案提取：下载视频后自动转文字，可选择是否保留原视频。
- 本地 SenseVoiceSmall 转写，支持单个/多个视频和整个文件夹。
- 豆包云端转写，显示视频数量和总时长，单项失败自动重试两次。
- 云端失败任务手动重试，并更新原 TXT 对应内容。
- 可选同时导出普通文案和带开始/结束时间的时间轴文案。
- 豆包 API Key 使用操作系统安全存储加密保存。
- 主页采集日志自动保留最近 20 份，便于定位漏读或混入问题。
- **内置 MCP Server 与 Codex Skill**：支持在 Codex、Claude Desktop、Cursor、Antigravity 等桌面智能体对话中直接发链接调用视频下载、文案提取与本地转文字（自动复用软件内授权会话与加密 API Key，支持软件未打开时静默后台拉起）。
- **极速增量更新、4 线程分片与国内加速通道**：在「设置」→「关于与更新」一键检测 GitHub 最新 Release，支持可选「国内加速通道 / GitHub 官方直连」与 4 线程分片并发下载、实时网速与预计剩余时间展示、秒级取消不卡顿、官方 SHA-256 完整性校验；老版本默认推荐超轻量增量更新包（约 1.5～2 MB，含原子备份与失败自动回滚），新版启动后自动清理本地更新包。

## 支持状态

| 平台/能力 | 当前状态 |
| --- | --- |
| Windows 10/11 x64 免安装版 / 安装包 | 当前主要测试与交付平台（当前版本 `1.4.0`，内置应用图标、自定义素材库位置、统一设置中心、MCP 一键接入与极速增量更新） |
| Mac ARM64 | 打包目标已配置，但当前仓库缺少 Mac 原生工具，尚未在本项目副本验证 |
| 抖音主页采集 | 需要在软件授权窗口登录抖音 |
| 小红书主页采集 | 依赖当前公开网页结构和登录状态 |
| 微信视频号下载 | 需在软件「视频号授权」窗口登录本人腾讯元宝网页账号（独立隔离会话，不导出明文 Cookie） |
| TikTok 下载 | 使用内置 yt-dlp；受地区网络、登录状态和平台更新影响 |

## 环境要求

### Windows 开发环境

- Windows 10 或 Windows 11 x64。
- Node.js 20 或更高版本，推荐 Node.js 22 LTS。
- npm 10 或更高版本。
- 可访问 npm 依赖源和目标短视频平台的网络。
- 至少预留约 2GB 项目空间；本地模型、依赖和发布目录体积较大。

从源码本地开发/打包前，请按 [vendor/README.md](./vendor/README.md) 补齐 Windows 版 FFmpeg、yt-dlp、sherpa-onnx 和 SenseVoiceSmall 模型（因单文件超过 GitHub 100MB 限制，代码仓库不包含这些原生二进制和模型文件）。

## 第一次安装

在项目根目录打开 PowerShell：

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd run lint
```

使用 `npm.cmd ci` 可以严格按 `package-lock.json` 安装依赖，适合新电脑恢复项目。

如果 `npm.cmd ci` 无法连接 `registry.npmmirror.com`，先检查网络或 npm registry，再决定是否重新生成锁文件，不要直接删除 `package-lock.json`。

## 迁移到新电脑

### 必须复制

```text
src/
vendor/
build/
package.json
package-lock.json
tsconfig.json
tsconfig.main.json
vite.config.ts
tailwind.config.ts
postcss.config.cjs
index.html
.gitignore
AGENTS.md
UI_DESIGN.md
PROJECT_CONTEXT.md
ARCHITECTURE.md
DEVELOPMENT_LOG.md
TODO.md
README.md
```

其中 `vendor` 约 357MB，包含本地运行所需的 Windows 原生工具和 SenseVoice 模型，最容易在复制时漏掉。

### 不需要复制

```text
node_modules/   新电脑用 npm.cmd ci 重装
dist/           构建时重新生成，而且当前包含旧 database.js 残留
release/        构建时重新生成；仅在需要保留当前免安装版作对照时复制
.git/           当前是空目录，不包含可用历史
```

### 不要放进项目交接包

- `%APPDATA%` 下的 API Key、浏览器 Cookie 和登录数据。
- `%USERPROFILE%\Videos\短视频采集助手` 下的用户素材，除非单独备份且已确认版权和隐私。
- 系统临时目录中的音频和下载缓存。

换电脑后应重新登录平台，并在软件里重新输入豆包 API Key。

## 开发启动

```powershell
npm.cmd run dev
```

开发模式会同时启动 Vite、TypeScript watch 和 Electron，并自动打开 DevTools。

## 类型检查与构建

```powershell
npm.cmd run lint
npm.cmd run build
```

Windows 免安装目录：

```powershell
npm.cmd run dir:win
```

输出位置：

```text
release/win-unpacked/短视频采集助手.exe
```

Windows 安装包：

```powershell
npm.cmd run dist:win
```

输出约定：

```text
release/短视频采集助手-1.4.0-Setup.exe
release/ShortVideoAssistant-1.4.0-Patch.zip
```

## 桌面智能体接入（Codex / Antigravity / MCP）

从 `1.1.0` 起内置标准 **MCP Server**，从 `1.1.1` 起提供 **「智能体接入」一键配置面板**（现位于右上角 **「设置」→「智能体接入」**）：

- **零门槛自动适配不同电脑**：自动探测本机软件真实安装路径（不限 C/D 盘或免安装版目录）、自动探测 Node.js 路径；**即使电脑没有安装 Node.js，也会自动切换为内置免 Node 模式（`ELECTRON_RUN_AS_NODE=1`）运行 MCP**。
- **支持自定义路径与无损写入**：自动识别 `CODEX_HOME` / `~/.codex/config.toml` 与 `~/.gemini/config/mcp_config.json`，支持点击「选择其他路径」指定自定义配置文件；写入前自动保留原有其他 MCP 配置并生成 `.bak` 备份，且支持一键复制配置片段给 Cursor / Claude Desktop 等其他客户端。

### 推荐方式：软件内一键接入（无需命令行）

1. 打开「短视频采集助手」，点击右上角 **「设置」**，切换到左侧 **「智能体接入」**。
2. 选择 **Codex** 或 **Antigravity**，核对目标配置文件路径（如需自定义可点「选择其他路径」）。
3. 保持勾选「同步写入智能体使用说明（SKILL.md）」，点击 **「一键写入配置」**，重启对应智能体即可直接在对话中发链接调用。

### 手动配置参考（Codex `~/.codex/config.toml`）

安装版默认配置（若修改过安装目录或使用免安装版，将路径替换为实际位置）：

```toml
[mcp_servers.short_video_assistant]
command = "node"
args = ["C:/Program Files/short-video-material-assistant/resources/mcp/server.cjs"]
```

如果使用源码或免安装版，也可以指定可执行文件路径：

```toml
[mcp_servers.short_video_assistant]
command = "node"
args = ["D:/你的路径/release/win-unpacked/resources/mcp/server.cjs"]
```

### 2. 安装 Codex Skill（可选，推荐）

将 [docs/codex-skill/SKILL.md](./docs/codex-skill/SKILL.md)（安装包中位于 `resources/mcp/skill/SKILL.md`）复制到 `%USERPROFILE%\.agents\skills\short-video-material-assistant\SKILL.md`，重启 Codex 后即可直接在对话中发送短视频链接让智能体调用：

- `get_assistant_status`：查询运行状态、素材库目录、视频号授权与云端 Key 状态（不返回密钥/Cookie）。
- `download_videos`：批量下载一条或多条链接到素材库。
- `extract_copywriting`：自动下载并转文字，把提取后的文案全文回传给智能体继续分析或改写（默认走免费本地 SenseVoiceSmall，显式指定 `mode: "cloud"` 才用豆包云端）。
- `transcribe_local_media`：批量转写本机视频文件或文件夹（不删除用户原视频）。
- `open_auth_window`：授权过期时弹出抖音或视频号（腾讯元宝）登录窗口供本人扫码。

软件未打开时，MCP 会自动以 `--background` 静默后台拉起，闲置 15 分钟后自动退出；期间手动打开桌面图标会无缝恢复到前台界面。

## Mac ARM64 构建

Mac 必须在 Mac 电脑上构建。先按 `vendor/README.md` 补齐：

```text
vendor/bin/darwin-arm64/ffmpeg
vendor/bin/darwin-arm64/yt-dlp
vendor/sherpa-onnx/runtime/darwin-arm64/bin/sherpa-onnx-offline
vendor/sherpa-onnx/models/sense-voice/model.int8.onnx
vendor/sherpa-onnx/models/sense-voice/tokens.txt
```

然后执行：

```bash
npm ci
npm run lint
npm run dir:mac
npm run dist:mac
```

当前 `identity: null`，生成的 Mac 包没有正式签名和公证，只适合开发测试。

## 配置说明

### 环境变量

当前项目不需要创建 `.env`。开发脚本会自动设置 `VITE_DEV_SERVER_URL`，不要手工写入 API Key。

### 豆包云端 API

1. 在火山引擎开通豆包录音文件识别服务并取得 API Key。
2. 打开软件的“视频转文本”模块，切换到“云端算力”。
3. 点击“算力设置”，输入 Key 并验证连接。
4. 验证成功后 Key 由操作系统安全加密保存，界面不会回显原文。

换电脑或换 Windows 用户后需要重新输入 Key，因为安全存储通常不能跨电脑解密。不要把 API Key 放进项目文件、README、日志或聊天截图。

### 平台登录

- 抖音主页采集必须先点击右上角「设置」→「平台授权」→「抖音授权」并登录。
- 微信视频号单视频下载/文案提取需先点击右上角「设置」→「平台授权」→「微信视频号授权」并登录腾讯元宝网页版（独立隔离分区存储，不写入明文文件）。
- 小红书主页采集可先用主页按钮打开页面并完成登录。
- 平台 Cookie 属于用户数据，不在项目目录中；迁移项目时不要复制登录 Cookie。

## 默认数据位置

| 内容 | 默认位置 |
| --- | --- |
| 素材库 | `%USERPROFILE%\Videos\短视频采集助手`（可在「设置」→「存储与素材库」自定义） |
| 视频 | `<素材库>\videos`（默认 `%USERPROFILE%\Videos\短视频采集助手\videos`） |
| 常规软件设置（如自定义素材库路径） | `%APPDATA%\短视频采集助手\app-settings.json`（仅存非敏感配置） |
| API Key、Cookie、日志 | Electron 用户数据目录，通常为 `%APPDATA%\短视频采集助手` |
| 主页采集日志 | 用户数据目录下 `logs\profile-collect-*.jsonl` |
| 临时音视频 | Windows 临时目录，正常结束后自动清理 |

当前运行代码不使用 SQLite，也没有历史记录数据库。`dist` 中存在一个未被引用的旧 `database.js`，详见 `TODO.md`。

## 项目目录

```text
src/main/       Electron 主进程、下载、主页采集和转写
src/preload/    安全 IPC 桥接
src/renderer/   React 用户界面
src/shared/     共享 TypeScript 类型
vendor/         原生工具与本地模型，迁移时必须保留
build/          应用图标
dist/           可重新生成的编译结果
release/        可重新生成的发布产物
```

新开发者应依次阅读：`AGENTS.md`、`PROJECT_CONTEXT.md`、`ARCHITECTURE.md`、`TODO.md`、`DEVELOPMENT_LOG.md`、`UI_DESIGN.md`。

## 常见问题

### 1. `npm.cmd ci` 失败

- 确认 Node.js 和 npm 版本。
- 确认网络可访问 lockfile 中的 npm 镜像。
- 不要复制旧电脑的 `node_modules` 作为长期解决方案；应在新电脑重新安装。

### 2. 抖音主页显示未登录或读不到全部作品

- 先在“抖音授权”窗口登录。
- 用主页按钮打开正确博主页面，再点击“读取作品”。
- 保留窗口直到采集完成。
- 如果仍异常，读取用户数据目录最新的 `profile-collect-*.jsonl`，不要直接放宽作者过滤规则。

### 3. 主页列表混入其他作者内容

当前代码有作者 ID 严格校验。再次出现时先保存采集日志和输入主页链接，检查平台页面/API 是否改变；不要通过“补足作品数量”加入未验证内容。

### 4. 点击暂停后仍有视频在下载

当前暂停只阻止后续任务启动，已经开始的最多两个任务会继续完成。界面提示“当前正在下载的任务完成后会停住”是预期行为。

### 5. 下载视频在 Windows 默认播放器无法播放

部分平台源视频使用 HEVC/H.265。工具会保留原始编码以避免损失，使用支持 HEVC 的播放器即可。若文件只有画面或只有声音，则应检查 FFmpeg 合并流程和下载日志。

### 6. 云端转写失败

- 先进入“算力设置”重新验证连接。
- 检查账户余额、服务权限和网络。
- 单个视频会自动尝试三次；批量结束后可点击“重试失败任务”。
- 手动重试记录只在当前软件进程有效，退出后会丢失。

### 7. 时间轴 TXT 没有生成

只有云端模式支持时间轴。必须在开始任务前勾选“同时导出时间轴文案”；普通文案无论是否勾选都会保留。

### 8. 免安装版和桌面快捷方式功能不同

免安装版位于 `release/win-unpacked`，桌面快捷方式可能仍指向旧安装版。重新构建并安装当前版本前，以免安装版为准。

## 发布前检查

1. 执行 `npm.cmd run lint`。
2. 清理旧 `dist`，避免已删除源码的编译残留进入 app.asar。
3. 执行 `npm.cmd run dir:win`。
4. 检查 app.asar 中 package 版本和业务文件。
5. 人工验证抖音、TikTok、小红书下载和两种转写模式。
6. 最后才执行 `npm.cmd run dist:win` 并验证安装、快捷方式和卸载。

## 开源协议与合规说明

- 本项目源码采用 [GNU General Public License v3.0 (GPL-3.0)](./LICENSE) 开源协议。
- FFmpeg、yt-dlp、sherpa-onnx 与 SenseVoiceSmall 模型归各自上游项目所有，遵循其各自开源许可证。
- 请仅下载你拥有版权、已获授权或平台规则允许保存的公开素材。平台网页、接口和风控策略可能随时变化，解析与主页采集需要持续维护，不能保证对所有链接永久有效。
