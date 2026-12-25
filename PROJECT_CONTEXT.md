# PROJECT CONTEXT

> 最后核对：2026-12-25  
> 当前源码版本：`1.4.0`  
> 当前产品名：短视频采集助手  
> 当前主要交付平台：Windows 10/11 x64

## 1. 项目名称

**短视频采集助手**（npm 包名：`short-video-material-assistant`）

这是一个面向内容运营人员的 Electron 桌面工具，用于下载公开短视频、采集博主主页视频，以及把视频语音批量转换为简体中文 TXT 文案。

## 2. 项目目标

- 让不懂代码的用户通过粘贴分享文案完成下载和文案提取。
- 支持单条视频、博主主页批量任务和已有本地视频三种素材入口。
- 在本地识别与豆包云端识别之间提供可切换方案。
- 默认把素材和文本保存到固定素材库，并清楚展示进度、失败数和输出位置。
- 优先保证 Windows 免安装版稳定运行，再扩展其他平台。

## 3. 产品功能介绍

| 功能 | 当前实现 | 主要说明 |
| --- | --- | --- |
| 单个视频下载 | 已实现 | 可从完整分享文案中提取一个或多个 HTTP 链接，界面定位为单视频使用；默认只下载视频。 |
| 抖音下载 | 已实现 | 优先使用软件内浏览器与登录会话解析，必要时刷新过期媒体地址。 |
| TikTok 下载 | 已实现于源码 | 使用内置 `yt-dlp` 下载并调用 FFmpeg 合并视频和音频；仍需真实网络环境回归。 |
| 小红书单条下载 | 已实现于通用解析链 | 通过 `yt-dlp`、浏览器解析和通用页面解析逐级尝试。 |
| 文案提取 | 已实现 | 自动下载视频、按当前转写模式生成 TXT；默认清理中间视频，勾选后保留原视频。 |
| 博主主页采集 | 已实现 | 支持抖音和小红书主页，滚动读取作品、按作者身份过滤、过滤非视频作品、弹窗预览和选择。 |
| 博主主页批量下载 | 已实现 | 按博主名建文件夹，文件名加入“第 N 条”，支持全选/取消全选、失败重试、队列暂停/继续。 |
| 下载后批量转文本 | 已实现 | 博主视频全部处理后可自动转写，模式继承“视频转文本”模块。 |
| 本地视频转文字 | 已实现 | 可选择单个/多个视频或整个文件夹，使用 SenseVoiceSmall，本地每批 2 个视频。 |
| 豆包云端转文字 | 已实现 | 顺序逐个上传音频，单项失败自动重试两次，可手动重试本次运行的失败项。 |
| 时间轴文案 | 已实现 | 仅云端模式可选；默认关闭，开启后同时输出普通 TXT 和 `*-时间轴.txt`。 |
| API Key 安全保存 | 已实现 | 使用 Electron `safeStorage` 加密到系统用户数据目录，不写入源码或普通配置。 |
| 微信视频号下载 | 已实现 | 借道腾讯元宝网页端隔离分区登录态（`persist:yuanbao-auth`），优先 H.264 MP4 直链。 |
| 桌面智能体调用（MCP / Codex） | 已实现（1.1.0+） | 内置仅限本机 `127.0.0.1` + 随机 Bearer Token 的桥接服务、零依赖 `mcp/server.cjs` 与「智能体接入」一键配置弹窗（含免 Node.js 自动兜底）。 |
| 检查更新、分片加速与增量更新 | 已实现（1.4.0） | 一键检查 GitHub Latest Release，支持可选国内加速通道（自动回退 GitHub 官方）+ 4 线程 HTTP Range 分片并发下载 + 实时网速/剩余时间 + 毫秒级取消 + 官方 SHA-256 完整性校验；提供约 1.5～2 MB 增量更新包（`Patch.zip`）与原子备份/回滚应用，支持安装后自动删除更新包。 |
| 自定义素材库位置与统一设置中心 | 已实现（1.3.0） | 顶部栏精简为「打开素材库」与「设置」，设置弹窗内分 4 个二级菜单（存储与素材库 / 平台授权 / 智能体接入 / 关于与更新）；支持自定义素材库默认位置、写权限探针校验、立即生效、磁盘不可用时自动安全回退默认目录，且绝不删除旧目录已有素材。 |
| 历史记录 / SQLite | 当前未启用 | 现有源码没有数据库模块，也没有历史记录界面。 |

## 4. 当前实现状态

### 已确认

- `package.json` 和当前 Windows 免安装包内的 `app.asar` 均为 `1.0.4`。
- 2026-08-25 执行 `npm.cmd run lint` 通过，渲染进程和主进程 TypeScript 类型检查无错误。
- `release/win-unpacked/短视频采集助手.exe` 是当前 `1.0.4` 免安装版。
- 下载、主页采集、本地转写、云端转写、时间轴输出和安全存储均存在完整源码调用链。

### 当前开发边界

- 本次审计没有自动打开软件，也没有实际登录平台、下载视频或消耗豆包 API 额度。
- 当前根目录的安装包是旧版 `短视频采集助手-1.0.1-Setup.exe`，不是 `1.0.4`。
- Mac ARM64 打包脚本已配置，但仓库只带 Windows 原生工具；Mac 运行和打包未在本项目副本中验证。
- 项目没有可用的 Git 历史；根目录 `.git` 是空目录，`git status` 无法使用。

## 5. 技术栈

| 层级 | 技术 |
| --- | --- |
| 桌面容器 | Electron 33 |
| 前端 | React 18、TypeScript、Vite 6 |
| 样式 | Tailwind CSS 3、Lucide React |
| 主进程 | Node.js、Electron IPC、Electron `net` / `session` / `safeStorage` |
| 视频解析与下载 | 软件内 Chromium、`yt-dlp`、Electron 下载会话 |
| 音视频处理 | FFmpeg |
| 本地 ASR | sherpa-onnx + SenseVoiceSmall int8 |
| 云端 ASR | 火山引擎豆包录音文件识别 API 2.0 |
| 中文转换 | `opencc-js`，繁体转简体 |
| 打包 | electron-builder、NSIS |

### 当前审计环境与直接依赖

- Node.js：`22.22.3`
- npm：`10.9.8`
- Electron：`33.4.11`
- React / React DOM：`18.3.1`
- TypeScript：`5.9.3`
- Vite：`6.4.2`
- Tailwind CSS：`3.4.19`
- electron-builder：`25.1.8`
- FFmpeg：`8.1.1 essentials build`
- sherpa-onnx：目录版本 `1.13.2`
- SenseVoiceSmall：int8 模型目录标记 `2025-09-09`
- yt-dlp：二进制已包含，本次审计读取自报版本时遇到临时解压权限错误，精确版本未确认

实际安装版本来自 2026-08-25 的 `npm.cmd ls --depth=0`。`package.json` 使用兼容版本范围，重装时应以 `package-lock.json` 为准。

## 6. 项目目录说明

```text
爆款素材采集助手/
├─ src/
│  ├─ main/                 Electron 主进程、解析、下载、采集、转写
│  ├─ preload/              安全 IPC 桥接
│  ├─ renderer/             React 界面与样式
│  └─ shared/               主进程和界面共享类型
├─ vendor/                  FFmpeg、yt-dlp、sherpa-onnx、SenseVoice 模型
├─ build/                   应用图标
├─ dist/                    TypeScript/Vite 编译结果，可重新生成
├─ release/                 Windows 免安装目录和历史安装包
├─ package.json             依赖、脚本、electron-builder 配置
├─ package-lock.json        npm 锁文件
├─ UI_DESIGN.md             当前界面规范
├─ AGENTS.md                Codex 开发约定
├─ PROJECT_CONTEXT.md       新助手快速理解项目的入口
├─ ARCHITECTURE.md          架构与数据流
├─ DEVELOPMENT_LOG.md       开发事实和最近改动
└─ TODO.md                  后续任务和已知问题
```

`node_modules`、`dist` 和 `release` 都不是继续开发所必需的源文件；`vendor` 中的原生工具和大模型文件必须保留或在新电脑重新补齐。

## 7. 核心模块说明

| 模块 | 职责 | 依赖关系 |
| --- | --- | --- |
| `src/main/main.ts` | 创建窗口、关闭菜单、注册导航保护与全部 IPC、串联下载和转写 | 调用 DownloadManager、TranscriptionManager、安全存储 |
| `src/main/download-manager.ts` | 下载队列、进度、媒体地址刷新、视频音频合并、文案提取下载 | 调用 parsers、profile-crawler、yt-dlp、FFmpeg |
| `src/main/parsers.ts` | 分享链接提取、短链跳转、按平台选择解析策略 | 调用 browser-parser 和 yt-dlp |
| `src/main/browser-parser.ts` | 用隐藏 Chromium 监听媒体请求并解析抖音等页面 | 使用 Electron BrowserWindow / debugger |
| `src/main/yt-dlp.ts` | 调用内置 yt-dlp、导出会话 Cookie、TikTok 下载 | 调用 native-tools 和 FFmpeg |
| `src/main/profile-crawler.ts` | 打开/复用主页窗口、滚动、监听接口、作者校验、非视频过滤和日志 | 使用 BrowserWindow、DevTools Network、DOM |
| `src/main/transcription-manager.ts` | 文件选择、本地/云端转写、进度、失败重试、时间轴输出 | 调用 FFmpeg、sherpa-onnx、cloud-asr、OpenCC |
| `src/main/cloud-asr.ts` | 豆包任务提交、轮询、错误解析、分句时间戳提取 | 直接调用火山引擎 HTTPS API |
| `src/main/secure-settings.ts` | API Key 加密保存、读取和清除 | Electron safeStorage |
| `src/main/native-tools.ts` | 按操作系统与 CPU 架构寻找 vendor 原生工具 | 为下载和转写提供路径 |
| `src/main/app-settings.ts` | 非敏感应用配置读写（`app-settings.json`，如自定义素材库根目录），与安全加密存储严格隔离 | Electron userData |
| `src/main/paths.ts` | 素材库位置解析（支持自定义路径、写权限校验、回退默认与旧目录迁移）、文件名清理 | 调用 app-settings 与 Electron 系统路径 |
| `src/preload/preload.ts` | 向界面暴露白名单 API，隔离 Node 能力 | 对应 main.ts 的 IPC 频道 |
| `src/shared/types.ts` | 平台、任务、进度、转写和 IPC 类型契约 | 主进程、preload、renderer 共用 |
| `src/renderer/App.tsx` | 四模块工作台、弹窗、状态聚合、用户操作 | 只通过 preload API 访问主进程 |
| `src/renderer/styles.css` | 全局样式和按钮/面板组件类 | Tailwind CSS |

## 8. 重要代码文件说明

### `src/main/profile-crawler.ts`

这是当前最复杂、最容易受第三方页面变化影响的文件。核心策略是：

1. 从分享文案提取主页 URL，并确认最终页面确实是主页。
2. 抖音必须检测到登录 Cookie 才开始采集，降低首页推荐内容混入风险。
3. 通过 DevTools Network 读取主页作品接口，同时从当前作品网格 DOM 补充顺序。
4. 作品必须通过目标作者 ID 校验；图文/文章类作品加入过滤计数，不进入下载列表。
5. 页面逐步向下滚动，达到作品总数、底部标记、稳定次数或 5 分钟上限后结束。
6. 日志保存在用户数据目录 `logs/profile-collect-*.jsonl`，最多保留 20 份。

### `src/main/download-manager.ts`

- 下载队列最多并发 2 个任务。
- 暂停只阻止后续排队任务启动，已经开始的任务会继续完成。
- 抖音媒体可能分别提供视频流和音频流，代码下载后用 FFmpeg `-c copy` 合并。
- TikTok 视频走 `yt-dlp` 的 `bestvideo*+bestaudio/best`。
- 401/403/404 或部分 Chromium 下载错误会触发重新解析媒体地址。

### `src/main/transcription-manager.ts`

- 本地模式：FFmpeg 转 16kHz 单声道 WAV，每批 2 个视频，sherpa-onnx 使用 2 至 4 个线程。
- 云端模式：逐个视频提取 48kbps MP3，读取为 Buffer 后 Base64 提交；单个音频上限 95MB。
- 每个云端任务最多尝试 3 次，结果按原视频顺序写入 TXT。
- 手动重试状态只保存在当前进程内存，重启软件后不能继续旧任务的失败重试。

## 9. 数据流程说明

### 单视频下载

```text
分享文案 -> 提取 URL -> 短链跳转 -> 浏览器/yt-dlp/页面解析
-> 获得视频与音频地址 -> 下载 -> 必要时 FFmpeg 合并 -> 素材库
```

### 博主主页批量

```text
主页分享文案 -> 打开授权浏览器 -> 确认主页/登录状态
-> Network 接口 + DOM 滚动采集 -> 作者 ID 校验 -> 过滤非视频
-> 用户勾选作品 -> 双并发下载 -> 博主同名文件夹
-> 可选：全部完成后批量转文字
```

### 云端视频转文字

```text
视频列表 -> 统计时长并确认（手动选择视频/文件夹时）
-> FFmpeg 提取 MP3 -> Base64 提交豆包 -> 轮询结果
-> OpenCC 转简体 -> 按原顺序写入普通 TXT
-> 可选：解析 utterances 并额外写入时间轴 TXT
```

### 文案提取

```text
分享文案 -> 下载到“文案提取-时间戳”目录 -> 继承当前转写模式
-> 生成文案提取结果.txt -> 默认删除中间媒体，或按用户勾选保留
```

## 10. 存储、数据库与配置

### 配置文件

| 文件 | 作用 | 迁移注意事项 |
| --- | --- | --- |
| `package.json` | npm 脚本、依赖、产品名、版本和 electron-builder 配置 | 版本发布前只在这里统一升级版本号。 |
| `package-lock.json` | 锁定完整 npm 依赖树 | 必须复制；新电脑优先执行 `npm.cmd ci`。 |
| `tsconfig.json` | Renderer、preload 和共享类型的检查规则 | 开启 strict 和未使用变量检查。 |
| `tsconfig.main.json` | Main、preload、shared 的 CommonJS 编译规则 | 输出到 `dist/main`，当前不会自动清理旧文件。 |
| `vite.config.ts` | Renderer 构建、别名、端口与相对资源路径 | 开发端口固定为 5173。 |
| `tailwind.config.ts` | 微信绿色、阴影和样式扫描目录 | UI 修改要同步遵守 `UI_DESIGN.md`。 |
| `postcss.config.cjs` | Tailwind 和 Autoprefixer | 无用户配置。 |
| `index.html` | Renderer HTML 入口和窗口标题 | 产品改名时需要同步。 |
| `vendor/README.md` | Windows/Mac 原生工具放置约定 | 新平台打包前必须核对。 |
| `AGENTS.md` | 新 Codex 的项目开发约束 | 迁移后优先阅读。 |
| `UI_DESIGN.md` | 页面布局、控件和交互规范 | UI 修改时必须同步更新。 |

### 硬编码配置审计

当前代码没有个人电脑绝对路径，但有以下产品级常量：

| 位置 | 固定值 | 影响 |
| --- | --- | --- |
| `main.ts` | 主窗口 `1280 x 914`，最小尺寸相同 | 小屏设备不能缩得更小。 |
| `download-manager.ts` | 下载并发 `2` | 平衡速度和平台风控；修改后要重测暂停和进度。 |
| `profile-crawler.ts` | 最多 360 次滚动、5 分钟、500 条、稳定 28/36 次 | 防止无限采集；超大主页或慢网络可能提前停止。 |
| `profile-crawler.ts` | 最多保留 20 份采集日志 | 控制用户数据目录体积。 |
| `transcription-manager.ts` | 本地每批 2 个、2 至 4 线程 | 控制 CPU 与内存占用。 |
| `transcription-manager.ts` | 云端音频上限 95MB、每项最多 3 次尝试 | 超长视频需拆分；失败后再继续下一项。 |
| `cloud-asr.ts` | 30 秒请求超时、3.5 秒轮询、最多 240 次 | 单任务最长可等待约 14 分钟。 |
| `cloud-asr.ts` | 豆包 endpoint、Resource ID、model name | 服务协议变化时必须修改源码并发布新版本。 |
| `paths.ts` | 素材库名“短视频采集助手” | 产品再次改名时需考虑旧目录迁移。 |

这些不是本地路径依赖，但目前分散在业务文件里。短期应保持稳定；后续需要频繁调整时再集中到单一配置模块。

### 当前持久化数据

| 数据 | 默认位置 | 说明 |
| --- | --- | --- |
| 素材库 | `%USERPROFILE%\Videos\短视频采集助手`（支持自定义） | 视频在 `videos` 子目录；按博主/文案提取任务继续分目录；自定义路径保存在 `app-settings.json`。 |
| 常规软件设置 | `%APPDATA%\短视频采集助手\app-settings.json` | 仅保存非敏感偏好设置（如 `libraryRoot`），不含任何 API Key 或 Cookie。 |
| API Key | `%APPDATA%\短视频采集助手\cloud-asr-key.enc` | 位置由 `app.getPath("userData")` 决定，内容经系统安全存储加密。 |
| 浏览器授权 Cookie 导出 | 用户数据目录下 `browser-auth-cookies.txt` | Netscape 文本格式，供 yt-dlp 使用；当前不是加密文件。 |
| 主页采集日志 | 用户数据目录下 `logs/profile-collect-*.jsonl` | 自动保留最近 20 份。 |
| 临时下载/音频 | 系统临时目录 | 正常流程结束时清理。 |

### 数据库现状

- **当前运行代码不使用数据库。** `src/main` 没有数据库文件，`package.json` 也没有 SQLite 依赖。
- `dist/main/main/database.js` 是历史编译残留，未被 `main.js` 导入，却被当前 `app.asar` 一起打包。
- 该旧文件曾定义 `history.sqlite` 的 `downloads` 表，字段包括作品 ID、平台、源地址、解析地址、标题、文案、作者、视频/封面/音乐路径、状态、错误和时间戳，并使用 WAL。
- 由于源码和依赖都已移除，它不是当前数据结构，也没有数据库迁移流程。后续应在构建前清理 `dist`，避免旧文件继续进入发布包。

### 环境变量与第三方 API

- 没有 `.env` 或 `.env.example`，当前也没有需要用户手工配置的环境变量。
- `VITE_DEV_SERVER_URL` 只由 npm 开发脚本临时注入。
- 豆包 API Key 通过界面输入，不应加入环境变量、源码、日志或交接包。
- 豆包接口地址和资源 ID 在 `src/main/cloud-asr.ts` 中硬编码：这是稳定配置，但服务升级时需要修改并重新打包。

## 11. 当前运行方式

### 首次安装依赖

```powershell
npm.cmd ci
```

### 类型检查

```powershell
npm.cmd run lint
```

### 开发运行

```powershell
npm.cmd run dev
```

开发模式会自动打开 Electron DevTools。不要在用户正在使用正式版时同时运行开发版，以免同时操作同一素材目录和登录会话。

### Windows 免安装版

```powershell
npm.cmd run dir:win
```

输出：`release/win-unpacked/短视频采集助手.exe`

### Windows 安装包

```powershell
npm.cmd run dist:win
```

输出约定：`release/短视频采集助手-<version>-Setup.exe`

## 12. 开发注意事项

1. 先阅读 `AGENTS.md`、本文件、`ARCHITECTURE.md`、`TODO.md`、`UI_DESIGN.md`。
2. 不要把 API Key、Cookie、手机号或个人绝对路径写入代码和文档。
3. 主页采集修改必须同时考虑作者校验、作品顺序、非视频过滤和采集日志，不能只改滚动速度。
4. 视频下载必须保留音视频合并逻辑，不能只下载画面流或音频流。
5. 转写结果必须按输入视频顺序写入；失败重试只能替换对应编号。
6. 时间轴文案默认关闭，只在云端模式主动勾选后生成。
7. 文案提取默认允许删除它自己创建的中间媒体，但不能删除用户原有视频。
8. 每次发布前先彻底清理并重建 `dist`，确认没有 `database.js` 等历史残留，再检查 `app.asar` 版本。
9. Windows 发布前至少执行 `npm.cmd run lint`、`npm.cmd run dir:win` 和真实下载/转写回归；不要只看编译成功。
10. API Key 和平台登录状态与 Windows 用户/电脑绑定，迁移到新电脑后必须重新登录、重新输入 Key。
