# 短视频采集助手开发约定

## 项目目标与用户

- 面向不熟悉技术的内容运营人员，提供短视频下载、博主主页采集和视频转文字能力。
- 优先保证操作简单、状态清楚、任务可恢复和 Windows 免安装版稳定运行。

## 技术栈

- Electron、React、TypeScript、Tailwind CSS、Node.js。
- `yt-dlp` 负责部分平台解析与下载，FFmpeg 负责音频提取，SenseVoiceSmall 负责本地识别，豆包 ASR 负责云端识别。

## 常用命令

- 类型检查：`npm.cmd run lint`
- 开发运行：`npm.cmd run dev`
- Windows 免安装目录：`npm.cmd run dir:win`
- Windows 安装包：`npm.cmd run dist:win`

## 目录

- `src/main`：Electron 主进程、下载、平台解析、转写。
- `src/preload`：安全 IPC 桥接。
- `src/renderer`：React 界面。
- `src/shared`：主进程与界面共享类型。
- `vendor`：FFmpeg、yt-dlp、SenseVoice 等本地工具。
- `release/win-unpacked`：Windows 免安装版。

## 业务保护要求

- 不得破坏抖音、TikTok、小红书已有下载流程。
- 云端 API Key 必须继续使用系统安全存储，不得写入源码、日志或普通配置。
- 视频转文字结果必须按原视频顺序写入，失败重试只能替换对应条目。
- 默认只输出普通文案；时间轴文案必须由用户主动勾选。
- 不删除用户视频和文本，除非用户在文案提取流程中明确选择不保留源视频。

## UI 规范

- 遵循 `UI_DESIGN.md`，保持微信绿色系的紧凑桌面效率工具风格。
- 使用 Lucide 图标、统一按钮和复选框，不新增营销式大标题或装饰性卡片。
- 主要操作状态必须包含加载、成功、失败和禁用反馈。
- UI 修改必须调用 `desktop-ui-quality` Skill，并同步更新 `UI_DESIGN.md`。

## 验证

- 所有修改至少通过 `npm.cmd run lint`。
- 交付免安装版时执行 `npm.cmd run dir:win`。
- 用户未要求界面测试时，不自动打开软件。
