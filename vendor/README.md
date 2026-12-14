# vendor 跨平台原生工具与模型放置说明

由于 FFmpeg、yt-dlp、sherpa-onnx 与 SenseVoiceSmall 模型体积较大（单文件超过 GitHub 100 MB 限制），**开源代码仓库不包含这些二进制与模型文件**。

- **普通用户**：建议直接前往本仓库的 **GitHub Releases** 下载已内置全部工具和模型的 Windows 安装包（`短视频采集助手-*-Setup.exe`），安装即可开箱使用，无需手动配置本目录。
- **开发者（源码运行/自行打包）**：请从各自官方渠道下载以下文件并按目录结构放置。

## Windows x64 目录结构

```text
vendor/ffmpeg.exe
vendor/yt-dlp.exe
vendor/sherpa-onnx/sherpa-onnx-v1.13.2-win-x64-static-MT-Release-no-tts/bin/sherpa-onnx-offline.exe
vendor/sherpa-onnx/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/model.int8.onnx
vendor/sherpa-onnx/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/tokens.txt
```

参考官方来源与已测试版本：
- **FFmpeg**（`8.1.1-essentials_build`）：https://www.gyan.dev/ffmpeg/builds/ 或 https://ffmpeg.org/download.html
- **yt-dlp**（`2026.03.17`）：https://github.com/yt-dlp/yt-dlp/releases
- **sherpa-onnx**（`v1.13.2`）：https://github.com/k2-fsa/sherpa-onnx/releases
- **SenseVoiceSmall int8 模型**（`sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09`）：https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models

## Mac ARM64 目录结构（实验性）

```text
vendor/bin/darwin-arm64/ffmpeg
vendor/bin/darwin-arm64/yt-dlp
vendor/sherpa-onnx/runtime/darwin-arm64/bin/sherpa-onnx-offline
vendor/sherpa-onnx/models/sense-voice/model.int8.onnx
vendor/sherpa-onnx/models/sense-voice/tokens.txt
```

如果要兼容 Intel Mac，把 `darwin-arm64` 换成 `darwin-x64` 再放一套即可。通用二进制也可以放到 `darwin-universal` 目录。
