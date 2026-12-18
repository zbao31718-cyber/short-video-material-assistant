---
name: short-video-material-assistant
description: 使用「短视频采集助手」MCP 工具批量下载抖音、TikTok、小红书、微信视频号短视频，提取简体中文口播文案/时间轴，或批量转写本地视频文件夹。当用户在对话中直接发送短视频分享链接要求下载、提文案、改写口播稿或转写本地视频时触发。
---

# 短视频采集助手（Codex Skill）

本 Skill 配合 `short_video_assistant` MCP Server 使用，让你在对话中直接调用本机安装的「短视频采集助手」，自动复用软件里已经登录好的抖音/微信视频号（腾讯元宝）会话与系统安全加密的豆包 API Key。

## 可用工具与调用策略

1. **检查状态 (`get_assistant_status`)**
   - 当首次调用或不确定视频号授权 / 豆包云端 Key 是否已配置时，先调用本工具查看状态。
   - 严禁向用户索要或打印 Cookie / API Key 原文。

2. **下载视频 (`download_videos`)**
   - 场景：用户发送了一条或多条抖音、TikTok、小红书、微信视频号分享文案/链接，要求把视频下载到本地。
   - 直接把完整文案（可含多条链接）传给 `text`；如果用户指定了归类目录，传给 `subfolder`。
   - 完成后向用户汇报成功/失败数量与每个视频的本地保存路径。

3. **提取文案 (`extract_copywriting`)**
   - 场景：用户发链接要求“提文案”、“看口播内容”、“拆解脚本”或“帮我改写”。
   - **费用保护红线**：
     - 默认传 `mode: "local"`（本地 SenseVoiceSmall 免费离线识别）。
     - 只有用户明确要求“用云端/豆包”或“导出时间轴”时，才传 `mode: "cloud"`；时间轴文案仅在用户明确要求时传 `exportTimeline: true`。
   - 默认 `keepSourceVideo: false`；如果用户说“顺便保留原视频”，传 `keepSourceVideo: true`。
   - 工具会直接返回 `transcriptText` 与本地 TXT 路径，你可以直接基于 `transcriptText` 帮用户总结、拆解或改写脚本。

4. **本地视频/文件夹转文字 (`transcribe_local_media`)**
   - 场景：用户提供了本机视频文件或文件夹的绝对路径，要求批量转文字。
   - 同样默认 `mode: "local"`，仅在用户要求时传 `mode: "cloud"` / `exportTimeline: true`。
   - 工具绝不会删除用户原有视频文件。

5. **处理未授权错误 (`open_auth_window`)**
   - 如果下载微信视频号报错提示需要「视频号授权」，或抖音解析提示需要登录，调用 `open_auth_window`（`platform: "weixin"` 或 `"douyin"`）帮用户弹出软件内置授权窗口，提示用户完成扫码后告诉你继续重试。
   - 切勿尝试绕过任何平台登录或验证码。
