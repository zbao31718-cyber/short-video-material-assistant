# 开发日志

> 本文件是对当前源码和发布产物的事实整理，不是 Git 提交日志。  
> 项目当前没有可用 Git 历史，日期无法精确追溯的改动按功能阶段记录。  
> 最后核对：2026-12-25

## 1. 当前进度

- 当前版本：`1.4.0`
- 当前产品名：短视频采集助手
- 主平台：Windows 10/11 x64
- 当前可用交付：`release/win-unpacked/短视频采集助手.exe`（`1.4.0` 免安装版）
- 当前安装包与增量包：`release/短视频采集助手-1.4.0-Setup.exe` 与 `release/ShortVideoAssistant-1.4.0-Patch.zip`（2026-12-25 已干净构建并清理旧版 `1.3.0` 安装包）
- 类型检查与测试：2026-12-25 执行 `npm.cmd run lint`、7 项更新引擎本地模拟测试（4 线程分片、2ms 秒级取消、SHA-256 篡改拦截与镜像回退、增量包构建与原子回滚）、1280×914 截图验收与 `npm.cmd run dist:win` 均已通过
- 人工验证：2026-12-14 用户已实测微信视频号下载功能可用；其余平台回归与安装包安装/卸载验证按 `TODO.md` 清单跟进

## 2. 已完成开发内容

### 基础桌面应用

- Electron + React + TypeScript + Tailwind CSS 项目结构。
- 主进程、preload、渲染进程分层，主窗口启用 context isolation 和 sandbox。
- 微信绿色系双栏四模块工作台。
- 主窗口固定最小尺寸，隐藏系统菜单栏，使用系统资源管理器打开素材库。

### 分享链接解析与下载

- 从完整分享文案中提取 HTTP/HTTPS 链接并去重。
- 支持抖音、TikTok、小红书和通用链接的平台识别。
- 抖音使用软件内浏览器监听网络媒体地址，并保持浏览器静音。
- TikTok 使用内置 yt-dlp 解析和下载，FFmpeg 合并最佳视频/音频流。
- 下载地址遇到 401/403/404 或部分 Chromium 错误时重新解析刷新。
- 分离的视频和音频通过 FFmpeg 无转码合并为 MP4，保留原始编码质量。
- 下载进度、成功/失败计数和失败原因展示。

### 博主主页采集

- 可在软件内打开抖音或小红书博主主页并复用当前窗口采集。
- 抖音采集前检查登录 Cookie；未登录时停止，避免误采首页推荐。
- 通过 DevTools Network 和作品网格 DOM 双通道读取作品。
- 按作者 ID 严格匹配，过滤其他博主内容。
- 过滤抖音文章/图文和小红书非视频笔记，并显示过滤数量。
- 逐步向下滚动，结合页面作品总数、底部标记和稳定次数判断结束。
- 作品列表弹窗支持全选、取消全选和单项选择。
- 列表和下载文件名按“第 N 条”标记，最早作品为第 1 条。
- 按博主名称创建同名文件夹。
- 下载完成后可选自动批量转文本。
- 采集诊断日志保留最近 20 份。

### 下载队列

- 最多并发两个下载任务。
- 支持暂停后续下载和继续队列。
- 支持主页失败任务重新下载。
- 支持清空主页输入、读取结果和下载状态。

### 视频转文字

- 本地 SenseVoiceSmall int8 模型，支持中、英、日、韩、粤语模型文件。
- FFmpeg 将视频音频转换为 16kHz 单声道 WAV。
- 本地每批处理 2 个视频，使用 2 至 4 个 CPU 线程，降低长期批量任务资源占用。
- OpenCC 将结果统一转换为简体中文。
- 可选择单个/多个视频，也可递归选择文件夹。
- 输出按文件排序和视频编号写入同一个 TXT。

### 豆包云端算力

- 接入火山引擎豆包录音文件识别 API 2.0。
- API Key 通过 Electron `safeStorage` 加密保存。
- 软件启动时可检测并验证已保存 Key。
- 用户可验证连接、替换 Key、清除 Key。
- 手动选择云端转写时先统计视频数量与总时长，再确认是否开始。
- 音频逐个提交，单个任务失败后自动重试两次。
- 本次运行结束后可点击“重试失败任务”，并替换原 TXT 对应条目。
- 可选输出带分句开始/结束时间的时间轴 TXT，默认关闭。

### 文案提取

- 粘贴视频分享文案后自动下载并转写。
- 转写模式继承“视频转文本”模块的本地/云端选择。
- 云端时间轴开关同时作用于文案提取。
- 默认删除该流程创建的原视频和临时音频，可勾选保留原视频。
- 完成后弹窗显示结果并可直接打开 TXT。

### 迁移与兼容

- 产品名由旧的“抖音素材采集助手”迁移为“短视频采集助手”。
- 首次运行可尝试迁移旧素材库目录和旧用户数据目录。
- 原生工具路径支持按 `win32-x64`、`darwin-arm64` 等平台/架构查找。
- electron-builder 已配置 Windows x64 和 Mac ARM64 目标。

## 3. 最近修改内容

以下内容由当前 `1.0.4` 源码和构建时间确认属于最近阶段：

| 修改 | 修改原因 | 当前结果 |
| --- | --- | --- |
| 云端时间轴文案 | 用户需要带开始和结束时间的可编辑文案 | 豆包请求按需开启 `show_utterances`，同时保留普通 TXT。 |
| 文案提取继承时间轴开关 | 避免文案提取和视频转文字行为不一致 | 文案提取使用同一 `cloudExportTimeline` 状态。 |
| 单/多视频选择 | 过去只能选择文件夹，单个视频操作不方便 | 新增“选择视频”入口，支持多选。 |
| 云端用量确认 | 用户需要在消耗 API 额度前看到数量和总分钟数 | 手动视频/文件夹入口会先探测总时长并弹窗确认。 |
| 云端失败自动重试和手动重试 | 批量任务中偶发网络/API 失败会造成缺项 | 每项最多 3 次尝试；本次运行可重试失败索引并更新原 TXT。 |
| TikTok 专用下载路径 | 通用媒体直链对 TikTok 不稳定 | TikTok 下载固定走 yt-dlp + FFmpeg。 |
| 主页作品过滤与顺序 | 过去出现其他作者内容、图文作品和顺序混乱 | 加入登录检查、作者 ID 校验、非视频过滤和 DOM 顺序。 |
| 安全保存 API Key | 免安装版重启后需要重复输入 Key | 使用系统 safeStorage 持久化。 |

## 4. 遇到的问题与处理

| 问题 | 根因 | 处理方式 | 状态 |
| --- | --- | --- | --- |
| 解析时电脑自动播放视频声音 | 隐藏浏览器中的 video/audio 元素自动播放 | BrowserWindow 全局静音，并在页面脚本中暂停媒体 | 已解决 |
| 下载视频只有画面或只有声音 | 平台返回分离的视频流和音频流 | 分别下载后用 FFmpeg `-c copy` 合并 | 已解决 |
| Windows 默认播放器提示编码不支持 | 部分抖音视频本身是 HEVC/H.265 | 保留源编码，建议使用支持 HEVC 的播放器 | 产品边界 |
| 下载时弹出系统“保存位置”窗口 | Chromium 下载回退没有固定保存路径 | 使用独立下载 session 并调用 `item.setSavePath` | 已解决 |
| 关闭软件后主进程报 Object destroyed | 长任务仍向已销毁窗口发送事件 | 发送事件前检查 BrowserWindow/WebContents 是否销毁 | 已解决 |
| 主页混入其他博主推荐内容 | 早期只按页面 URL/DOM 抓取，没有严格核对作者 | 登录检查、目标作者 key、接口作者匹配和可疑标题过滤 | 已解决并保留日志 |
| 主页作品读取不全 | 懒加载、虚拟列表、接口返回延迟、过早判定到底 | 单向滚动、稳定轮次、网络补充、总数对比和末尾等待 | 已明显改善，仍受平台变化影响 |
| 文章/图文作品拖慢结束并进入列表 | 非视频内容与普通作品共用主页列表 | 根据作品类型和可用视频结构过滤并计数 | 已解决 |
| 本地转写占用高且长批次越来越慢 | 大批次并行、模型和临时音频造成持续资源压力 | 改为每批 2 个、线程数限制 2 至 4、每批清理临时目录 | 已优化，仍属 CPU 密集任务 |
| 云端批量偶发失败 | 网络、平台任务状态或单个音频异常 | 每项自动重试两次，并提供本次运行手动重试 | 已实现 |
| 云端 API Key 重启后丢失 | 早期只保存在 React 内存 | safeStorage 加密持久化 | 已解决；换电脑仍需重输 |
| 安装版与当前源码不一致 | 后续只重建了免安装版 | 2026-12-14 已重新打包 `1.0.4` 安装包并移除旧版 `1.0.1` | 已解决 |

## 5. 当前已知工程问题

1. ~~`dist/main/main/database.js` 是已经删除源码后留下的旧编译文件，并存在于当前 `app.asar`~~（2026-12-14 已通过干净构建彻底移除）。
2. ~~`build:main` 不会先清空 `dist/main`，同类历史文件以后仍可能再次进入发布包~~（2026-12-14 已在 `package.json` 新增 `clean` 脚本并接入 `build`）。
3. ~~`.git` 目录为空，项目没有版本历史、标签或可回滚基线~~（2026-12-14 已初始化 Git 仓库并建立 `1.0.4` 基线提交）。
4. 没有自动化测试文件，当前主要依赖 TypeScript 检查和人工真实流程测试。
5. 浏览器 Cookie 会导出为用户数据目录中的普通文本文件，未加密，也没有明确的使用后删除策略。
6. 云端失败任务索引只保存在内存中，软件重启后不能重试上次失败项。
7. “暂停下载”只暂停后续排队任务，正在执行的最多两个任务不会中断。
8. Mac 原生工具没有放入当前 `vendor`，Mac ARM64 构建配置尚未形成可验证交付。
9. `package-lock.json` 的依赖下载地址主要指向 `registry.npmmirror.com`；新网络环境不可访问时需要切换 npm registry 后重建锁文件。

## 6. 当前开发状态判定

### 可视为完成的主流程

- Windows 免安装版四个主要业务模块。
- 抖音/小红书主页读取、筛选和选择下载。
- 本地 SenseVoice 转写。
- 豆包云端转写、自动重试、手动重试和时间轴 TXT。
- API Key 安全保存。

### 仍处于持续维护的部分

- 抖音、小红书、TikTok 页面解析与反风控兼容。
- 主页完整性、顺序和非视频类型识别。
- 云端 API 真实响应格式与费用提示体验。
- Mac ARM64 原生工具与打包验证。

### 尚未完成的工程化工作

- 干净构建机制。
- Git 版本管理。
- 自动化测试与发布前回归清单。
- 当前版本安装包重建与验证。
- 可跨重启恢复的任务记录。

## 7. 本次交接审计记录

2026-08-25 完成以下检查：

- 阅读 `src/main`、`src/preload`、`src/renderer`、`src/shared` 全部核心源码。
- 核对 `package.json`、lockfile、TypeScript、Vite、Tailwind 和 electron-builder 配置。
- 核对 `vendor` 原生工具和模型文件。
- 核对 `release/win-unpacked/resources/app.asar` 的 package 版本为 `1.0.4`。
- 确认旧安装包为 `1.0.1`。
- 执行 `npm.cmd ls --depth=0`，依赖树完整。
- 执行 `npm.cmd run lint`，通过。
- 未启动软件、未下载视频、未调用豆包 API、未执行 Mac 构建。

## 8. 2026-12-14 改动记录（新机接管与构建修复）

### 修改文件

- `package.json`：
  - 新增跨平台清理脚本 `"clean": "node -e \"require('node:fs').rmSync('dist', { recursive: true, force: true })\""`。
  - 修改 `"build"` 为 `"npm run clean && npm run build:renderer && npm run build:main"`，避免已删除源码的历史编译产物继续残留进 `dist` 和 `app.asar`。
  - 修复 `"start"` 脚本中 `wait-on` 路径笔误：由不存在的 `dist/main/main.js` 改为与 `main` 字段和 `tsconfig.main.json` 输出一致的 `dist/main/main/main.js`，消除 `npm.cmd run dev` 卡死问题。

### 验证结果

- `npm.cmd run lint` 通过（退出码 `0`）。
- 使用国内镜像（`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`）完成 `npm.cmd run dir:win`，重新生成 `release/win-unpacked/短视频采集助手.exe`（版本 `1.0.4`）。
- 核查 `dist/main/` 与 `release/win-unpacked/resources/app.asar`：`dist/main/main/database.js` 已彻底消失，`main.js`、`preload.js`、`renderer/index.html` 完整。
- 环境排查补充：本机实测 `vendor/yt-dlp.exe` 版本为 `2026.03.17`；本机未安装 Git，待安装后补建 `1.0.4` Git 基线。

### 微信视频号下载支持（借道腾讯元宝网页版）

- 新增 `src/main/weixin-sph.ts`：通过独立隔离的 Electron 会话分区（`persist:yuanbao-auth`）读取用户自行登录的腾讯元宝网页端 Cookie（`hy_user` / `hy_token`，不导出明文文件、不写入日志），调用元宝解析接口换取临时凭据并查询视频号详情，优先挑选 H.264 MP4 直链（回退 H.265 / 默认直链）。
- 更新 `src/shared/types.ts`、`src/preload/preload.ts`、`src/main/parsers.ts`、`src/main/download-manager.ts`、`src/main/main.ts`：新增 `"weixin"` 平台识别，将 `weixin.qq.com/sph/...` 与 `channels.weixin.qq.com/finder-preview/pages/sph?id=...` 链接接入单视频下载与文案提取流程，注册 `auth:openWeixin` 与 `auth:getWeixinStatus` IPC，并在外部协议拦截列表中补充 `weixin:`。
- 更新 `src/renderer/App.tsx` 与 `UI_DESIGN.md`：顶部栏新增同风格「视频号授权」次级按钮，支持打开腾讯元宝登录窗口并在窗口切回后自动刷新绿色已授权圆点与提示；未授权或登录过期时给出清晰中文指引。
- 不改动抖音、TikTok、小红书现有下载、主页采集及转文字代码。
- 验证记录：用户实测微信视频号下载通过后，执行 `npm.cmd run lint` 与 `npm.cmd run dist:win` 成功生成 `release/短视频采集助手-1.0.4-Setup.exe`，并删除旧版 `release/短视频采集助手-1.0.1-Setup.exe`。

### 修复 Windows `.exe` 与桌面快捷方式图标

- 问题：`package.json` 设置了 `"signAndEditExecutable": false`（绕开未开 Windows 开发者模式时 `winCodeSign` 符号链接权限问题），导致 `electron-builder` 跳过 `.exe` 图标写入，桌面快捷方式显示 Electron 默认原子图标。
- 修改：新增 `build/after-pack.cjs` 并在 `package.json` 的 `build` 配置中挂载 `"afterPack": "build/after-pack.cjs"`，使用项目已有依赖 `resedit` 在 Windows 打包后将 `build/icon.ico`（绿色下载图标）及 `ProductName`/`FileDescription`/`1.0.4` 版本信息写入 `短视频采集助手.exe`。
- 验证：`npm.cmd run lint` 与 `npm.cmd run dist:win` 全部通过；脚本核查确认 `release/win-unpacked/短视频采集助手.exe` 内嵌图标与 `build/icon.ico` 字节一致、`INTEGRITY/ELECTRONASAR` 资源完整保留、Windows 文件属性显示 `短视频采集助手 1.0.4`，并已同步重建 `release/短视频采集助手-1.0.4-Setup.exe`（274.26 MB）。

### Git 基线建立与 GitHub 开源准备

- 安装 Git (`2.56.1`) 与 GitHub CLI (`2.106.1`)，初始化本地 `main` 分支并建立 `1.0.4` 开源基线提交。
- 加固 `.gitignore`：排除 `node_modules/`、`dist/`、`release/`、`.agents/`、`.env*`、`*.enc`、`*cookies*.txt` 以及超过 GitHub 单文件 100 MB 限制的 `vendor/` 原生工具与本地模型（保留 `vendor/README.md` 供开发者参考下载）。
- 新增官方 GNU GPL-3.0 协议文件 `LICENSE`，同步更新 `README.md` 与 `vendor/README.md`。
- 隐私与安全扫描确认待提交源码/文档零敏感信息、零个人路径、零 Cookie/API Key，先推送至 GitHub 私密仓库（Private）并发布 `v1.0.4` Release（附带 `短视频采集助手-1.0.4-Setup.exe` 安装包），待人工核验后公开。
- 公开后完善仓库展示：通过 `gh repo edit` 添加 12 个 GitHub Topics 检索标签（`douyin`、`xiaohongshu`、`tiktok`、`wechat-channels`、`video-downloader`、`sensevoice`、`sherpa-onnx`、`speech-to-text`、`asr`、`electron`、`windows`、`desktop-app`），并基于隔离空白会话截取主工作台与云端算力设置两张零隐私界面预览图（`docs/screenshots/workbench.png`、`docs/screenshots/cloud-asr-modal.png`）嵌入 `README.md`。

## 9. 2026-12-18 改动记录（模块文案修正 & v1.1.0 Codex MCP 接入）

- `src/renderer/App.tsx`：将左上角「单个视频下载」修改为「视频下载（支持多链接批量）」，将右上角「文案提取」修改为「文案提取（支持多链接批量）」，并同步更新说明文案、输入框提示与无障碍标签，如实反映两者的多链接批量提取与下载能力。
- `UI_DESIGN.md`、`README.md`、`docs/screenshots/`：同步更新模块名称与界面预览截图。
- **v1.1.0 桌面智能体调用（Codex / 通用 MCP）**：
  - 升级 `package.json` 与 `package-lock.json` 版本号至 `1.1.0`，并将 `mcp/` 与 `docs/codex-skill/` 纳入 `extraResources`（打包至 `resources/mcp/`）。
  - 新增 `src/main/agent-bridge.ts`：启动仅监听 `127.0.0.1` 随机端口的本地 HTTP 桥接服务，每次启动生成随机 32 字节 Bearer Token 写入 `%APPDATA%\短视频采集助手\agent-bridge.json`（权限 `0o600`），拒绝带 `Origin` 头的跨站请求，后台模式闲置 15 分钟自动退出。
  - 新增 `mcp/server.cjs`（零外部依赖标准 MCP stdio 服务）与 `docs/codex-skill/SKILL.md`，暴露 `get_assistant_status`、`download_videos`、`extract_copywriting`、`transcribe_local_media`、`open_auth_window` 5 个工具，自动复用现有登录态与系统加密豆包 API Key，软件未运行时自动以 `--background` 静默后台拉起。
  - 修改 `src/main/main.ts`：新增单实例锁 `app.requestSingleInstanceLock()` 与 `second-instance` 前台唤醒机制、支持 `--background` 模式，抽取共享的文案提取与平台授权窗口函数供 IPC 和本机桥接复用。
  - 修改 `src/main/download-manager.ts`（新增 `downloadBatchAndWait`）与 `src/main/transcription-manager.ts`（新增 `transcribeExistingPaths`），不改动任何原有 GUI 下载/转写链路。
  - 同步更新 `README.md`（Codex MCP 配置与 Skill 安装说明）、`ARCHITECTURE.md`、`PROJECT_CONTEXT.md`、`TODO.md`。
- **验证结果**：
  - `npm.cmd run lint` 与 `npm.cmd run dir:win` 通过；核查 `release/win-unpacked/短视频采集助手.exe` 版本信息为 `1.1.0`、内嵌绿色图标保留、`resources/mcp/server.cjs` 与 `resources/mcp/skill/SKILL.md` 已打入。
  - 实测端到端 MCP stdio 协议：`initialize`、`tools/list`（5 个工具）、`tools/call(get_assistant_status)` 自动静默拉起 `1.1.0` 后台模式并复用已有微信视频号授权（`weixinAuthLoggedIn: true`）；无 Token / 错误 Token 返回 `401`、带 `Origin` 跨站头返回 `403`；`/api/shutdown` 正常退出并清除运行态端口与口令。
- **v1.1.1 桌面智能体一键接入弹窗与免 Node 兜底**：
  - 升级 `package.json`、`package-lock.json` 与 `mcp/server.cjs` 版本号至 `1.1.1`；修复 `mcp/server.cjs` 在免 Node 模式（`ELECTRON_RUN_AS_NODE=1`）下拉起 `短视频采集助手.exe --background` 时清除该环境变量，确保后台拉起正常运行。
  - 新增 `src/main/agent-setup.ts`：动态探测本机软件安装路径、Node.js 路径（未安装 Node.js 时自动切换为内置免 Node 模式）、`CODEX_HOME`/`~/.codex/config.toml` 与 `~/.gemini/config/mcp_config.json`；实现 TOML/JSON 无损合并写入（保留其他 MCP 配置并自动生成 `.bak` 备份）、支持自定义路径选择、同步写入 `SKILL.md` 及配置复制。
  - 更新 `src/shared/types.ts`、`src/preload/preload.ts`、`src/main/main.ts`、`src/renderer/App.tsx`：新增 `agent:getIntegrationInfo` / `agent:pickConfigPath` / `agent:applyIntegration` IPC 与顶部栏「智能体接入」模态弹窗。
  - 同步更新 `UI_DESIGN.md`、`README.md`、`docs/screenshots/agent-setup-modal.png` 等文档与截图；通过 TOML/JSON 无损合并单元测试、免 Node 模式端到端 MCP 测试、`npm.cmd run lint` 与 `npm.cmd run dist:win`。

## 10. 2026-12-21 改动记录（v1.2.0 检查更新与安装后自动删除安装包）

- 版本号升级：`package.json`、`package-lock.json` 与 `mcp/server.cjs` 升级至 `1.2.0`。
- 新增 `src/main/app-updater.ts`：
  - 请求 GitHub Releases Latest 接口并用语义化版本比较检测新版，自动匹配平台安装包（Windows 优先 `Setup.exe`）。
  - 使用 Electron `net.request` 带实时进度条下载安装包至系统「下载」目录，严格白名单校验仅允许 GitHub 官方 HTTPS 域名与重定向，支持中途取消并清理 `.downloading` 临时文件。
  - 支持「安装完成后自动删除安装包」（默认勾选）：启动安装前记录受管安装包路径与目标版本号至 `%APPDATA%\短视频采集助手\pending-update-cleanup.json` 并自动退出旧软件以便 NSIS 覆盖安装；新版首次启动并确认版本已升级后安全自动删除该安装包并弹出清理提示（若中途取消安装则保留安装包，且绝不删除非本软件安装包文件）。
- 更新 `src/shared/types.ts`、`src/preload/preload.ts`、`src/main/main.ts`、`src/renderer/App.tsx`：顶部栏新增当前版本徽标与「检查更新」按钮及完整状态模态弹窗。
- 同步更新 `UI_DESIGN.md`、`README.md`、`PROJECT_CONTEXT.md`、`ARCHITECTURE.md`、`TODO.md` 与 `docs/screenshots/workbench.png`、`docs/screenshots/update-modal.png`。
- 验证：`npm.cmd run lint`、语义化版本/域名白名单/自动清理单元测试、GitHub 真实 Latest Release 连通测试与 `npm.cmd run dist:win` 全部通过。

## 11. 2026-12-24 改动记录（v1.3.0 自定义素材库默认位置 & 顶部栏精简与统一设置弹窗）

- 版本号升级：`package.json`、`package-lock.json` 与 `mcp/server.cjs` 升级至 `1.3.0`。
- **自定义素材库默认位置**：
  - 新增 `src/main/app-settings.ts`：在 `%APPDATA%\短视频采集助手\app-settings.json` 持久化非敏感应用偏好设置（`libraryRoot`），与 `safeStorage` 加密的 `cloud-asr-key.enc` 严格隔离。
  - 更新 `src/main/paths.ts`：新增 `getDefaultLibraryRoot`、`validateWritableDirectory`（创建并清理探针文件真实校验写权限，拒绝相对路径、普通文件、不可达磁盘、只读目录与 `videos` 同名文件冲突）、`resolveLibraryState`、`getLibrarySettingsInfo`、`updateLibraryRoot`、`resetLibraryRoot`；当自定义路径/外接磁盘不可用时自动安全回退默认位置并返回提醒，且绝不删除或移动原目录已有用户文件。
  - 更新 `src/main/download-manager.ts`：修复 `downloadVideosForCopywriting` 与 `buildFilePath` 直接读取缓存 `this.library` 的问题，统一改为实时调用 `this.getLibraryInfo()`，确保更改素材库后四大模块、「打开素材库」及 MCP 调用均立即生效无需重启。
  - 更新 `src/shared/types.ts`、`src/preload/preload.ts`、`src/main/main.ts`：新增 `LibrarySettingsInfo` 类型与 `library:getSettings` / `library:chooseRoot` / `library:resetRoot` IPC 通道。
- **顶部栏精简与四分页统一设置弹窗（方案 1）**：
  - 更新 `src/renderer/App.tsx`：顶部栏右侧从 5 个按钮精简为「打开素材库」与「设置」（有新版时绿点提示、自定义路径失效时琥珀色点提示）；点击「设置」打开统一模态窗口，左侧二级菜单分为「存储与素材库」「平台授权」「智能体接入」「关于与更新」4 个分页，100% 保留原有功能；云端「算力设置」保持就近留在「视频转文本」模块内。
  - 更新 `src/main/weixin-sph.ts`、`src/main/profile-crawler.ts`、`src/main/yt-dlp.ts`：同步授权提示文案为「点击右上角「设置」→「平台授权」」。
  - 同步更新 `UI_DESIGN.md`、`README.md`、`PROJECT_CONTEXT.md`、`ARCHITECTURE.md`、`TODO.md` 及 `docs/screenshots/` 零隐私截图。
- **验证结果**：
  - `npm.cmd run lint` 与 `npm.cmd run build` 通过；9 项自定义素材库单元测试（默认路径、自定义写入、动态切换、`DownloadManager` 实时生效、各类非法路径拦截、磁盘断开自动回退、重置保留旧文件、损坏配置降级）全部通过。
  - `npm.cmd run dir:win` 与 `npm.cmd run dist:win` 成功构建 `release/win-unpacked/短视频采集助手.exe` 及 `release/短视频采集助手-1.3.0-Setup.exe`（文件版本 `1.3.0`，内嵌绿色图标与 `resources/mcp/server.cjs` `1.3.0` 已核验，旧版 `1.2.0` 安装包已清理）。

## 12. 2026-12-25 改动记录（v1.4.0 极速增量更新、4 线程分片加速、实时网速与修复取消卡死）

- 版本号升级：`package.json`、`package-lock.json` 与 `mcp/server.cjs` 升级至 `1.4.0`。
- **修复「取消下载」卡死 Bug**（`src/main/app-updater.ts`）：
  - 根因：Electron `net.request` 开始响应后 `abort()` 触发 `aborted/close` 而非 `error`，且原代码在写入流未关闭时同步 `fs.rmSync` 触发 Windows `EBUSY`。
  - 修复：引入统一 `AbortController`、监听 `aborted`/`close` 与 `signal` 即时终止、按序关闭文件句柄后再清理临时文件，取消响应降至毫秒级（实测 ~2ms）且彻底解锁界面。
- **多线程分片下载 + 可选国内 GitHub 加速通道 + 官方 SHA-256 强制校验**：
  - `src/main/app-settings.ts`：持久化 `updateDownloadChannel`（`"mirror" | "github"`，默认 `"mirror"`）。
  - `src/main/app-updater.ts`：
    - 探测 `HTTP 206` Range 支持后自动启用 4 线程分片并发下载（单分片失败最多自动重试 2 次；不支持 Range 时自动降级单线程）。
    - 国内加速通道自动使用独立直连会话（绕开低速海外系统代理），优先走 `gh-proxy.com` → 备用 `ghproxy.net` → 自动回退 GitHub 官方直连；仅当官方 GitHub API 返回 `sha256` `digest` 时才启用第三方镜像，下载完毕强制比对本地 SHA-256，校验失败立即删除文件并切换备用通道。
    - 新增滑动窗口 `SpeedTracker`，实时推送平滑下载速率（`speedBytesPerSec`）与预计剩余时间（`etaSeconds`）。
- **超轻量增量更新包（`ShortVideoAssistant-<ver>-Patch.zip`）**：
  - `package.json`：在 `build.files` 中排除仅前端编译期使用的 `lucide-react` / `react` / `react-dom` 等依赖，将 `app.asar` 从 ~31.5 MB 瘦身至 ~6 MB（压缩后增量包约 1.5～2 MB，相比 274 MB 完整包缩小 99%）。
  - 新增 `build/make-patch.cjs` 并接入 `dir:win` / `dist:win` / `patch:win`：零外部依赖生成标准 Deflate-9 ZIP 增量包（含 `patch-manifest.json`、Electron 版本锁与逐文件 SHA-256）。
  - `src/main/app-updater.ts`：内置零依赖 PKZIP 解压与防路径穿越校验，核对 `electronVersion` 与逐文件 SHA-256 后，通过 UTF-8 BOM PowerShell 更新脚本等待主进程退出、自动备份旧文件、原子替换（支持 `C:\Program Files` UAC 提权，失败自动回滚恢复原版本）、自动重启新版并按开关清理更新包。
- **界面与文档更新**：更新 `src/shared/types.ts`、`src/preload/preload.ts`、`src/main/main.ts`、`src/renderer/App.tsx`、`UI_DESIGN.md`、`README.md`、`PROJECT_CONTEXT.md`、`ARCHITECTURE.md`、`TODO.md` 及 `docs/screenshots/workbench.png`、`docs/screenshots/update-modal.png`。
- **验证结果**：`npm.cmd run lint`、7 项更新引擎模拟测试、1280×914 截图验收与 `npm.cmd run dist:win`（完整安装包 + 增量包）全部通过。
  - 1280×914 离屏截图验收通过（主工作台与设置 4 分页均无横向/纵向溢出）。
