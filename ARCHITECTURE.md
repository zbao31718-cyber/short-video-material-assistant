# 系统架构

> 适用版本：`1.4.0`  
> 本文描述当前源码真实调用关系，不包含已经从源码移除的历史记录功能。

## 1. 架构概览

项目采用 Electron 标准的三层结构：

```mermaid
flowchart LR
    U[用户] --> R[React Renderer]
    R -->|window.shortVideoAssistant| P[Preload IPC Bridge]
    P -->|ipcRenderer.invoke / events| M[Electron Main Process]

    M --> D[DownloadManager]
    M --> T[TranscriptionManager]
    M --> S[Secure Settings]

    D --> PARSE[Parsers]
    PARSE --> BW[Browser Parser]
    PARSE --> YT[yt-dlp]
    D --> PC[Profile Crawler]
    D --> FF[FFmpeg]

    T --> FF
    T --> SV[SenseVoiceSmall]
    T --> ASR[Doubao ASR]

    D --> LIB[Videos Library]
    T --> TXT[TXT Outputs]
    S --> KEY[Encrypted API Key]
```

### 各层职责

- **Renderer**：只负责界面、用户输入、状态聚合和操作触发，不直接读取文件系统或执行命令。
- **Preload**：通过 `contextBridge` 暴露固定白名单 API，保证渲染进程不能直接使用 Node.js。
- **Main**：拥有文件系统、窗口、网络、子进程和安全存储权限，承担全部业务执行。
- **Native tools**：FFmpeg、yt-dlp、sherpa-onnx 作为外部子进程，由主进程按平台解析路径并启动。

## 2. 进程与安全边界

| 位置 | Node 集成 | Context Isolation | Sandbox | 说明 |
| --- | --- | --- | --- | --- |
| 主窗口 | 关闭 | 开启 | 开启 | 只通过 preload 访问主进程。 |
| 解析隐藏窗口 | 关闭 | 开启 | 开启 | 用于监听媒体请求，已静音。 |
| 授权/主页窗口 | 关闭 | 开启 | 开启 | 用户登录和主页滚动采集。 |
| 临时下载窗口 | 关闭 | 开启 | 开启 | Chromium 下载回退，代码指定保存路径，避免弹出保存对话框。 |

主进程还统一拦截 `bytedance:`、`douyin:`、`snssdk1128:`、`snssdk2329:`、`aweme:` 等外部协议，避免系统弹出“选择应用打开”的窗口。

## 3. 模块关系

```mermaid
flowchart TD
    MAIN[src/main/main.ts]
    PRE[src/preload/preload.ts]
    APP[src/renderer/App.tsx]
    TYPES[src/shared/types.ts]

    DM[src/main/download-manager.ts]
    TM[src/main/transcription-manager.ts]
    PARSERS[src/main/parsers.ts]
    BP[src/main/browser-parser.ts]
    YTDLP[src/main/yt-dlp.ts]
    PROFILE[src/main/profile-crawler.ts]
    CLOUD[src/main/cloud-asr.ts]
    NATIVE[src/main/native-tools.ts]
    PATHS[src/main/paths.ts]
    SECURE[src/main/secure-settings.ts]

    APP --> PRE
    PRE --> MAIN
    TYPES --> APP
    TYPES --> PRE
    TYPES --> MAIN

    MAIN --> DM
    MAIN --> TM
    MAIN --> SECURE
    DM --> PARSERS
    DM --> PROFILE
    DM --> YTDLP
    DM --> NATIVE
    DM --> PATHS
    PARSERS --> BP
    PARSERS --> YTDLP
    BP --> NATIVE
    YTDLP --> NATIVE
    TM --> CLOUD
    TM --> NATIVE
```

## 4. IPC 接口

Renderer 不直接调用主进程函数，所有功能经以下 IPC 频道完成：

| IPC 频道 | 方向 | 用途 |
| --- | --- | --- |
| `downloads:startBatch` | Renderer -> Main | 创建单视频或主页批量下载任务。 |
| `downloads:pause` / `downloads:resume` | Renderer -> Main | 暂停新任务启动 / 继续队列。 |
| `profile:collect` | Renderer -> Main | 读取博主主页作品。 |
| `profile:openPage` | Renderer -> Main | 打开主页窗口，供用户登录或预加载。 |
| `auth:openDouyin` | Renderer -> Main | 打开抖音授权窗口。 |
| `auth:openWeixin` / `auth:getWeixinStatus` | Renderer -> Main | 打开视频号（腾讯元宝）独立分区授权窗口 / 查询授权状态。 |
| `agent:getIntegrationInfo` / `agent:pickConfigPath` / `agent:applyIntegration` | Renderer -> Main | 探测本机与智能体配置路径、手动选择路径、无损写入 Codex / Antigravity MCP 与 Skill。 |
| `app:getInfo` / `update:getChannel` / `update:setChannel` / `update:*` / `update:downloadEvent` | Renderer <-> Main | 查询应用版本与启动清理提示、读写下载通道偏好、检测 GitHub 最新版本与增量/完整包元数据、4 线程分片带网速下载与秒级取消、官方 SHA-256 校验、启动增量热更新或完整安装并登记安装后自动清理。 |
| `library:open` | Renderer -> Main | 用系统资源管理器打开当前生效素材库。 |
| `library:getSettings` / `library:chooseRoot` / `library:resetRoot` | Renderer -> Main | 读取当前素材库路径与回退状态、选择并校验自定义素材库文件夹、恢复系统默认素材库位置。 |
| `file:openText` | Renderer -> Main | 只允许打开绝对路径的 `.txt` 文件。 |
| `transcription:startFiles` | Renderer -> Main | 选择一个或多个视频转写。 |
| `transcription:startFolder` | Renderer -> Main | 选择文件夹批量转写。 |
| `transcription:startLibraryFolder` | Renderer -> Main | 转写素材库内指定博主文件夹。 |
| `transcription:retryFailed` | Renderer -> Main | 重试当前进程内记录的云端失败任务。 |
| `transcription:getCloudKeyStatus` | Renderer -> Main | 查询系统是否保存过 API Key，不返回 Key 内容。 |
| `transcription:validateCloud` | Renderer -> Main | 验证 Key；成功后安全保存新 Key。 |
| `transcription:clearCloudKey` | Renderer -> Main | 清除加密 Key 文件。 |
| `copywriting:extract` | Renderer -> Main | 下载视频并调用当前转写模式生成文案。 |
| `downloads:event` | Main -> Renderer | 单项下载状态与进度。 |
| `profile:collectEvent` | Main -> Renderer | 主页打开、滚动、完成或失败状态。 |
| `transcription:event` | Main -> Renderer | 视频转文字进度。 |
| `copywriting:event` | Main -> Renderer | 文案提取下载与转写进度。 |

`src/shared/types.ts` 是以上接口的唯一类型契约。增加或修改 IPC 时，应同时更新 shared、preload、main 和 renderer，避免只改其中一层。

### 4.1 本机智能体桥接与 MCP Server（1.1.0 新增）

- `src/main/agent-bridge.ts`：在 Electron 主进程内启动仅监听 `127.0.0.1` 随机端口的本地 HTTP 桥接服务，每次启动生成 32 字节随机 Bearer Token 写入 `%APPDATA%\短视频采集助手\agent-bridge.json`（权限 `0o600`），并拒绝带浏览器 `Origin` 头的跨站请求。
- `mcp/server.cjs`（打包后位于 `resources/mcp/server.cjs`）：零外部依赖的标准 MCP stdio 服务，供 Codex 及其他 MCP 客户端调用 `get_assistant_status`、`download_videos`、`extract_copywriting`、`transcribe_local_media`、`open_auth_window`。
- 主进程通过 `app.requestSingleInstanceLock()` 保证单实例运行，支持 `--background` 后台静默模式（闲置 15 分钟自动退出）与前台窗口平滑唤醒。

## 5. 核心业务流程

### 5.1 单视频下载

```mermaid
sequenceDiagram
    participant UI as React UI
    participant DM as DownloadManager
    participant P as Parsers
    participant B as Browser/yt-dlp
    participant F as File/FFmpeg

    UI->>DM: startBatch(分享文案, video=true)
    DM->>P: parseShareLink(url)
    P->>B: 按平台解析
    B-->>P: ParsedShare
    P-->>DM: 视频/音频地址、标题、请求头
    DM->>F: 下载视频和可选音频
    F-->>DM: 合并后的 MP4
    DM-->>UI: downloads:event
```

解析顺序：

- 抖音：隐藏浏览器优先 -> yt-dlp -> 通用页面解析。
- TikTok / 小红书 / 未知平台：yt-dlp 优先 -> 隐藏浏览器 -> 通用页面解析。
- TikTok 实际下载固定走 yt-dlp，减少直链过期和分离流问题。

### 5.2 博主主页采集

```mermaid
sequenceDiagram
    participant UI as React UI
    participant M as Main
    participant C as Profile Crawler
    participant W as Platform Window
    participant D as DownloadManager

    UI->>M: 打开主页
    M->>W: loadURL(profileUrl)
    UI->>C: collectProfile(profileText)
    C->>W: 复用相同主页窗口
    C->>W: 检查主页、登录和作者 ID
    loop 向下滚动
        C->>W: 读取作品网格 DOM
        W-->>C: Network 主页接口响应
        C->>C: 作者校验、去重、过滤非视频
    end
    C-->>UI: 作品列表、总数、过滤数、警告
    UI->>D: 下载用户已选作品
```

关键约束：

- 抖音未登录时停止采集，不继续抓取首页推荐内容。
- 接口作品必须与目标主页作者 ID 匹配。
- 抖音文章/图文和小红书非视频笔记不进入下载列表。
- Map 的插入顺序用于保留采集顺序，界面用 `列表长度 - index` 生成“第 N 条”。

### 5.3 下载队列

```text
queued -> parsing -> downloading -> done / failed
```

- 队列最大并发：2。
- 暂停时不再从队列取新任务。
- 正在执行的任务不会被中断；它们完成后队列才真正停住。
- 没有跨进程任务持久化，关闭软件后队列消失。

### 5.4 本地视频转文字

```mermaid
flowchart LR
    V[视频列表] --> B[每批 2 个]
    B --> F[FFmpeg: 16kHz 单声道 WAV]
    F --> S[sherpa-onnx SenseVoiceSmall]
    S --> O[OpenCC 转简体]
    O --> T[按输入顺序写入 TXT]
```

本地识别只输出普通文案，不输出时间轴。临时 WAV 在每批结束时删除。

### 5.5 云端视频转文字

```mermaid
flowchart LR
    V[视频列表] --> P[探测总时长]
    P --> C[用户确认用量]
    C --> F[FFmpeg 提取 48kbps MP3]
    F --> S[豆包 submit]
    S --> Q[每 3.5 秒 query]
    Q -->|失败| R[最多再试 2 次]
    Q -->|成功| O[普通文案]
    Q -->|勾选时间轴| U[utterances 时间轴]
    O --> T[普通 TXT]
    U --> TT[时间轴 TXT]
```

- 云端任务按视频逐个进行，不会一次提交整个文件夹。
- 每个视频在内存中读取一份压缩音频并 Base64 编码，单个音频不能超过 95MB。
- 手动选择视频/文件夹时会先统计总时长并弹窗确认。
- 文案提取和主页下载后自动转写目前不调用这份用量确认弹窗。

### 5.6 文案提取

文案提取是组合流程，不是独立识别引擎：

1. `DownloadManager.downloadVideosForCopywriting` 顺序下载分享文案中的视频。
2. 创建 `文案提取-YYYYMMDD-HHMMSS` 临时业务文件夹。
3. `TranscriptionManager.transcribeExistingFolder` 使用当前本地/云端模式转写。
4. 默认删除该任务文件夹中的媒体文件；用户勾选“保存原视频”时保留。
5. 普通文案始终保留；云端时间轴勾选开启时额外保留时间轴 TXT。

## 6. 数据模型

主要共享模型定义在 `src/shared/types.ts`：

- `ParsedShare`：解析后的作品标题、作者、平台、媒体地址和请求头。
- `DownloadTask`：下载状态机、进度和产出文件。
- `ProfileVideoItem` / `ProfileBatchResult`：主页视频、作品总数和过滤数。
- `TranscriptionEvent` / `TranscriptionResult`：转写进度、成功失败数和输出路径。
- `CopywritingEvent` / `CopywritingResult`：组合流程的下载、转写和结果。
- `CloudAsrOptions`：API Key 和时间轴开关；Key 只在 IPC 调用期间传递。

当前没有持久化任务数据库，所有任务对象和云端失败索引只存在内存中。

## 7. 文件系统与持久化

```mermaid
flowchart TD
    APP[Electron App]
    APP --> LIB[%USERPROFILE%/Videos/短视频采集助手]
    APP --> UD[%APPDATA%/短视频采集助手]
    APP --> TMP[系统临时目录]

    LIB --> VIDEOS[videos/]
    VIDEOS --> PROFILE[博主同名文件夹]
    VIDEOS --> COPY[文案提取-时间戳]

    UD --> SETTINGS[app-settings.json]
    UD --> KEY[cloud-asr-key.enc]
    UD --> COOKIE[browser-auth-cookies.txt]
    UD --> LOGS[logs/profile-collect-*.jsonl]

    TMP --> DL[临时分离音视频]
    TMP --> AUDIO[临时 WAV/MP3]
```

### 安全说明

- API Key 使用 `safeStorage`，加密结果通常与当前操作系统用户和电脑绑定，不能当作可迁移凭据。
- 浏览器 Cookie 导出文件是普通文本，虽然位于用户数据目录，但仍应视为敏感文件；不应复制进项目或上传仓库。
- 主页采集日志可能包含公开标题、作品链接和作者标识，排查问题时可以使用，但对外发送前应检查内容。

## 8. 第三方接口

### 豆包录音文件识别 API

- Submit：`https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit`
- Query：`https://openspeech.bytedance.com/api/v3/auc/bigmodel/query`
- Resource ID：`volc.seedasr.auc`
- Model name：`bigmodel`
- 时间轴开关：请求字段 `show_utterances`
- 认证：HTTP Header `X-Api-Key`

接口地址和资源 ID 当前写在 `src/main/cloud-asr.ts`。如火山引擎升级协议，需要同步更新提交、查询、状态码和结果结构解析。

### 短视频平台

抖音、TikTok、小红书没有使用官方开放 API；实现依赖公开页面、登录会话、浏览器网络响应和 yt-dlp 提取器。因此页面结构、风控和地区网络变化都会影响稳定性。

## 9. 构建与发布

```mermaid
flowchart LR
    TS[TypeScript/React Source] --> VR[Vite Renderer Build]
    TS --> TM[tsc Main Build]
    VR --> DIST[dist/]
    TM --> DIST
    DIST --> EB[electron-builder]
    VENDOR[vendor/] --> EB
    ICON[build/icon.ico] --> EB
    EB --> UNPACKED[release/win-unpacked]
    EB --> NSIS[release/*-Setup.exe]
```

构建配置位于 `package.json`：

- Windows：NSIS x64，允许用户选择安装目录，创建桌面和开始菜单快捷方式。
- Mac：配置了 ARM64 DMG 和 ZIP，但当前项目副本缺少 Mac 原生工具，不能视为已可交付。
- `vendor` 整目录通过 `extraResources` 进入安装包。

当前 `build:main` 不会先清空 `dist/main`，因此已删除源码对应的旧 `.js` 仍可能残留并被打包。现有 `database.js` 就是实例。

## 10. 架构约束与维护重点

1. **平台解析是最脆弱边界**：所有修改应保留日志和严格作者校验，不能靠扩大抓取范围“凑数量”。
2. **下载与转写是长任务**：目前状态只在内存中；崩溃或退出后无法恢复。
3. **媒体格式不可假定**：抖音可能返回独立音频和 HEVC 视频，必须保留 FFmpeg 合并与播放器兼容提示。
4. **云端费用要可感知**：手动转写已有时长确认，自动组合流程仍需后续统一。
5. **构建必须干净**：发布前清理 `dist`、确认版本、检查 app.asar，避免历史文件进入交付包。
6. **跨平台不等于已验证**：原生工具、safeStorage、路径和打包签名均需分别在目标系统验证。
