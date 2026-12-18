import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { app, BrowserWindow, dialog } from "electron";
import OpenCC from "opencc-js";
import {
  transcribeDoubaoAudio,
  validateDoubaoAsrConnection,
  type CloudAudioFormat,
  type CloudTranscription
} from "./cloud-asr.js";
import { getFfmpegPath, getNativeToolHelp, getSenseVoiceModelPath, getSenseVoiceTokensPath, getSherpaOfflinePath } from "./native-tools.js";
import type { CloudAsrOptions, CloudAsrValidationResult, TranscriptionEvent, TranscriptionMode, TranscriptionResult } from "../shared/types.js";

type ProgressCallback = (event: TranscriptionEvent) => void;

interface CloudRunState {
  videos: string[];
  results: string[];
  timelineResults: string[];
  failedIndexes: number[];
  outputPath: string;
  timelineOutputPath?: string;
}

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mkv", ".avi", ".flv", ".webm", ".m4v"]);
const MAX_CLOUD_AUDIO_BYTES = 95 * 1024 * 1024;
const LOCAL_BATCH_SIZE = 2;
const CLOUD_MAX_ATTEMPTS = 3;
const CLOUD_RETRY_DELAY_MS = 2500;
const DURATION_PROBE_BATCH_SIZE = 4;
const toSimplified = OpenCC.Converter({ from: "tw", to: "cn" });

export class TranscriptionManager {
  private readonly cloudRuns = new Map<string, CloudRunState>();

  constructor(private readonly window: BrowserWindow) {}

  async validateCloudAsr(apiKey: string): Promise<CloudAsrValidationResult> {
    try {
      await validateDoubaoAsrConnection(apiKey);
      return { ok: true, message: "已连接" };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "连接失败" };
    }
  }

  async transcribeVideoFolder(mode: TranscriptionMode = "local", options?: CloudAsrOptions): Promise<TranscriptionResult | undefined> {
    const selected = await dialog.showOpenDialog(this.window, {
      title: "选择需要转文字的视频文件夹",
      properties: ["openDirectory"]
    });
    if (selected.canceled || selected.filePaths.length === 0) {
      return undefined;
    }

    const folderPath = selected.filePaths[0];
    const videos = findVideoFiles(folderPath);
    if (videos.length === 0) {
      throw new Error("这个文件夹里没有找到可识别的视频文件。");
    }
    if (mode === "cloud" && !(await this.confirmCloudUsage(videos))) {
      return undefined;
    }

    return this.transcribeVideos(
      videos,
      path.join(folderPath, "视频转文本结果.txt"),
      mode,
      options,
      (event) => this.emit(event)
    );
  }

  async transcribeVideoFiles(mode: TranscriptionMode = "local", options?: CloudAsrOptions): Promise<TranscriptionResult | undefined> {
    const selected = await dialog.showOpenDialog(this.window, {
      title: "选择需要转文字的视频",
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "视频文件",
          extensions: [...VIDEO_EXTENSIONS].map((extension) => extension.slice(1))
        }
      ]
    });
    if (selected.canceled || selected.filePaths.length === 0) {
      return undefined;
    }

    const videos = sortVideoPaths(
      selected.filePaths.filter((filePath) => VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase()))
    );
    if (videos.length === 0) {
      throw new Error("没有选择可识别的视频文件。");
    }
    if (mode === "cloud" && !(await this.confirmCloudUsage(videos))) {
      return undefined;
    }

    const outputFileName =
      videos.length === 1 ? `${path.basename(videos[0], path.extname(videos[0]))}-转文字.txt` : "视频转文本结果.txt";
    return this.transcribeVideos(
      videos,
      path.join(path.dirname(videos[0]), safeTextFileName(outputFileName)),
      mode,
      options,
      (event) => this.emit(event)
    );
  }

  async transcribeExistingFolder(
    folderPath: string,
    mode: TranscriptionMode = "local",
    options?: CloudAsrOptions,
    onProgress?: ProgressCallback,
    outputFileName = "视频转文本结果.txt"
  ): Promise<TranscriptionResult> {
    const videos = findVideoFiles(folderPath);
    if (videos.length === 0) {
      throw new Error("这个文件夹里没有找到可识别的视频文件。");
    }
    return this.transcribeVideos(
      videos,
      path.join(folderPath, safeTextFileName(outputFileName)),
      mode,
      options,
      onProgress || ((event) => this.emit(event))
    );
  }

  async transcribeExistingPaths(
    inputPaths: string[],
    mode: TranscriptionMode = "local",
    options?: CloudAsrOptions,
    onProgress?: ProgressCallback,
    outputFileName?: string
  ): Promise<TranscriptionResult> {
    const normalized = inputPaths.map((item) => item.trim()).filter(Boolean);
    if (normalized.length === 0) {
      throw new Error("请至少提供一个视频文件或文件夹路径。");
    }

    const collected: string[] = [];
    let singleFolderPath: string | undefined;
    for (const rawPath of normalized) {
      if (!path.isAbsolute(rawPath)) {
        throw new Error(`请提供绝对路径：${rawPath}`);
      }
      if (!fs.existsSync(rawPath)) {
        throw new Error(`路径不存在：${rawPath}`);
      }
      const stat = fs.statSync(rawPath);
      if (stat.isDirectory()) {
        if (normalized.length === 1) {
          singleFolderPath = rawPath;
        }
        collected.push(...findVideoFiles(rawPath));
      } else if (stat.isFile()) {
        if (VIDEO_EXTENSIONS.has(path.extname(rawPath).toLowerCase())) {
          collected.push(rawPath);
        }
      }
    }

    const videos = sortVideoPaths([...new Set(collected)]);
    if (videos.length === 0) {
      throw new Error("指定的路径里没有找到可识别的视频文件。");
    }

    const outputDir = singleFolderPath || path.dirname(videos[0]);
    const defaultName =
      !singleFolderPath && videos.length === 1
        ? `${path.basename(videos[0], path.extname(videos[0]))}-转文字.txt`
        : "视频转文本结果.txt";
    const outputPath = path.join(outputDir, safeTextFileName(outputFileName || defaultName));

    return this.transcribeVideos(
      videos,
      outputPath,
      mode,
      options,
      onProgress || ((event) => this.emit(event))
    );
  }

  private async transcribeVideos(
    videos: string[],
    outputPath: string,
    mode: TranscriptionMode,
    options: CloudAsrOptions | undefined,
    onProgress: ProgressCallback
  ): Promise<TranscriptionResult> {
    if (mode === "cloud") {
      return this.transcribeWithCloud(videos, outputPath, options, onProgress);
    }

    return this.transcribeLocally(videos, outputPath, onProgress);
  }

  private async transcribeLocally(videos: string[], outputPath: string, onProgress: ProgressCallback): Promise<TranscriptionResult> {
    const ffmpegPath = getFfmpegPath();
    const sherpaExe = getSherpaOfflinePath();
    const sherpaBinDir = path.dirname(sherpaExe);
    const modelPath = getSenseVoiceModelPath();
    const tokensPath = getSenseVoiceTokensPath();
    const modelArg = path.relative(sherpaBinDir, modelPath);
    const tokensArg = path.relative(sherpaBinDir, tokensPath);
    const threadCount = getThreadCount();

    if (!fs.existsSync(ffmpegPath)) {
      throw new Error(`缺少 ffmpeg，无法从视频里提取声音。${getNativeToolHelp()}`);
    }
    if (!fs.existsSync(sherpaExe) || !fs.existsSync(modelPath) || !fs.existsSync(tokensPath)) {
      throw new Error(`缺少 SenseVoiceSmall 本地识别引擎或模型。${getNativeToolHelp()}`);
    }

    const results: string[] = Array(videos.length).fill("");
    let completed = 0;
    let failed = 0;
    const startedAt = Date.now();

    onProgress({
      phase: "scanning",
      progress: 1,
      message: `找到 ${videos.length} 个视频，准备使用本地模式转文字（速度优先，每批 ${LOCAL_BATCH_SIZE} 个）`,
      currentIndex: 0,
      total: videos.length,
      outputPath
    });

    for (let batchStart = 0; batchStart < videos.length; batchStart += LOCAL_BATCH_SIZE) {
      const batch = videos.slice(batchStart, batchStart + LOCAL_BATCH_SIZE);
      onProgress({
        phase: "transcribing",
        progress: Math.round((batchStart / videos.length) * 100),
        message: `正在转换第 ${batchStart + 1} - ${Math.min(batchStart + batch.length, videos.length)} / ${videos.length} 个`,
        currentIndex: batchStart + 1,
        total: videos.length,
        outputPath
      });

      const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "short-video-transcribe-batch-"));
      const wavEntries: Array<{ videoIndex: number; wavPath: string }> = [];
      try {
        for (let offset = 0; offset < batch.length; offset += 1) {
          const videoIndex = batchStart + offset;
          const videoPath = batch[offset];
          const wavPath = path.join(tempDir, `${String(videoIndex + 1).padStart(4, "0")}.wav`);
          try {
            await runProcess(ffmpegPath, [
              "-hide_banner",
              "-loglevel",
              "error",
              "-y",
              "-i",
              videoPath,
              "-vn",
              "-ar",
              "16000",
              "-ac",
              "1",
              "-c:a",
              "pcm_s16le",
              wavPath
            ]);
            wavEntries.push({ videoIndex, wavPath });
          } catch (error) {
            failed += 1;
            const message = error instanceof Error ? error.message : "音频提取失败";
            results[videoIndex] = `视频${videoIndex + 1}：（识别失败：${message}）`;
          }
        }

        if (wavEntries.length > 0) {
          const recognition = await runProcess(
            sherpaExe,
            [
              `--tokens=${tokensArg}`,
              `--sense-voice-model=${modelArg}`,
              "--model-type=sense_voice",
              "--sense-voice-language=zh",
              "--sense-voice-use-itn=1",
              `--num-threads=${threadCount}`,
              "--debug=0",
              ...wavEntries.map((entry) => entry.wavPath)
            ],
            sherpaBinDir
          );

          const texts = extractSenseVoiceTexts(recognition.stdout + "\n" + recognition.stderr, wavEntries.length);
          wavEntries.forEach((entry, offset) => {
            const text = toSimplified(texts[offset] || "");
            results[entry.videoIndex] = `视频${entry.videoIndex + 1}：（${text || "未识别到清晰语音"}）`;
            completed += 1;
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "识别失败";
        for (const entry of wavEntries) {
          if (!results[entry.videoIndex]) {
            failed += 1;
            results[entry.videoIndex] = `视频${entry.videoIndex + 1}：（识别失败：${message}）`;
          }
        }
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
        fs.writeFileSync(outputPath, `\uFEFF${results.filter(Boolean).join("\r\n\r\n")}`, "utf8");
      }
    }

    onProgress({
      phase: "done",
      progress: 100,
      message: `转换完成：成功 ${completed} 个，失败 ${failed} 个，用时：${formatDuration(Date.now() - startedAt)}`,
      currentIndex: videos.length,
      total: videos.length,
      outputPath
    });

    return { outputPath, total: videos.length, completed, failed };
  }

  private async transcribeWithCloud(
    videos: string[],
    outputPath: string,
    options: CloudAsrOptions | undefined,
    onProgress: ProgressCallback
  ): Promise<TranscriptionResult> {
    const apiKey = options?.apiKey?.trim();
    if (!apiKey) {
      throw new Error("请先输入并验证云端算力 API Key");
    }

    const ffmpegPath = getFfmpegPath();
    if (!fs.existsSync(ffmpegPath)) {
      throw new Error(`缺少 ffmpeg，无法从视频里提取声音。${getNativeToolHelp()}`);
    }

    const results: string[] = Array(videos.length).fill("");
    const exportTimeline = Boolean(options?.exportTimeline);
    const timelineOutputPath = exportTimeline ? buildTimelineOutputPath(outputPath) : undefined;
    const timelineResults: string[] = Array(videos.length).fill("");
    let completed = 0;
    let failed = 0;
    const failedIndexes: number[] = [];
    const startedAt = Date.now();

    onProgress({
      phase: "scanning",
      progress: 1,
      message: `找到 ${videos.length} 个视频，准备使用云端算力转文字`,
      currentIndex: 0,
      total: videos.length,
      outputPath
    });

    const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "short-video-cloud-transcribe-"));
    try {
      for (let videoIndex = 0; videoIndex < videos.length; videoIndex += 1) {
        const videoPath = videos[videoIndex];
        const baseProgress = Math.round((videoIndex / videos.length) * 100);
        onProgress({
          phase: "transcribing",
          progress: baseProgress,
          message: `正在提取第 ${videoIndex + 1} / ${videos.length} 个视频的音频`,
          currentIndex: videoIndex + 1,
          total: videos.length,
          outputPath
        });

        try {
          const transcription = await this.transcribeCloudVideoWithRetry({
            apiKey,
            ffmpegPath,
            videoPath,
            tempDir,
            videoIndex,
            eventIndex: videoIndex + 1,
            eventTotal: videos.length,
            outputPath,
            includeTimestamps: exportTimeline,
            onProgress,
            label: `第 ${videoIndex + 1} / ${videos.length} 个`
          });

          const simplified = toSimplified(transcription.text || "");
          results[videoIndex] = `视频${videoIndex + 1}：（${simplified || "未识别到清晰语音"}）`;
          if (timelineOutputPath) {
            timelineResults[videoIndex] = formatTimelineResult(videoIndex, transcription);
          }
          completed += 1;
        } catch (error) {
          failed += 1;
          failedIndexes.push(videoIndex);
          const message = error instanceof Error ? error.message : "识别失败";
          results[videoIndex] = `视频${videoIndex + 1}：（识别失败：${message}）`;
          if (timelineOutputPath) {
            timelineResults[videoIndex] = `视频${videoIndex + 1}：\r\n（时间轴生成失败：${message}）`;
          }
        } finally {
          writeTranscriptionResults(outputPath, results);
          if (timelineOutputPath) {
            writeTranscriptionResults(timelineOutputPath, timelineResults);
          }
        }
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }

    this.cloudRuns.set(cloudRunKey(outputPath), {
      videos: [...videos],
      results: [...results],
      timelineResults: [...timelineResults],
      failedIndexes,
      outputPath,
      timelineOutputPath
    });

    onProgress({
      phase: "done",
      progress: 100,
      message: `转换完成：成功 ${completed} 个，失败 ${failed} 个${timelineOutputPath ? "，已同时导出时间轴文案" : ""}，用时：${formatDuration(Date.now() - startedAt)}`,
      currentIndex: videos.length,
      total: videos.length,
      outputPath
    });

    return { outputPath, timelineOutputPath, total: videos.length, completed, failed };
  }

  async retryFailedCloudTranscriptions(
    outputPath: string,
    options: CloudAsrOptions | undefined
  ): Promise<TranscriptionResult> {
    const apiKey = options?.apiKey?.trim();
    if (!apiKey) {
      throw new Error("请先输入并验证云端算力 API Key");
    }
    if (typeof outputPath !== "string" || !path.isAbsolute(outputPath)) {
      throw new Error("没有找到可重试的转写结果");
    }

    const run = this.cloudRuns.get(cloudRunKey(outputPath));
    if (!run || run.failedIndexes.length === 0) {
      throw new Error("当前没有可重试的云端失败任务，请先完成一次云端视频转文本");
    }

    const ffmpegPath = getFfmpegPath();
    if (!fs.existsSync(ffmpegPath)) {
      throw new Error(`缺少 ffmpeg，无法从视频里提取声音。${getNativeToolHelp()}`);
    }

    const retryIndexes = [...run.failedIndexes];
    const results = loadTranscriptionResults(run.outputPath, run.results);
    const timelineResults = [...run.timelineResults];
    const remainingFailures: number[] = [];
    const startedAt = Date.now();
    let recovered = 0;
    const tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "short-video-cloud-retry-"));

    try {
      for (let retryIndex = 0; retryIndex < retryIndexes.length; retryIndex += 1) {
        const videoIndex = retryIndexes[retryIndex];
        const videoPath = run.videos[videoIndex];
        this.emit({
          phase: "transcribing",
          progress: Math.round((retryIndex / retryIndexes.length) * 100),
          message: `正在重试原列表第 ${videoIndex + 1} 个视频`,
          currentIndex: retryIndex + 1,
          total: retryIndexes.length,
          outputPath: run.outputPath
        });

        try {
          const transcription = await this.transcribeCloudVideoWithRetry({
            apiKey,
            ffmpegPath,
            videoPath,
            tempDir,
            videoIndex,
            eventIndex: retryIndex + 1,
            eventTotal: retryIndexes.length,
            outputPath: run.outputPath,
            includeTimestamps: Boolean(run.timelineOutputPath),
            onProgress: (event) => this.emit(event),
            label: `重试 ${retryIndex + 1} / ${retryIndexes.length}（原视频${videoIndex + 1}）`
          });
          const simplified = toSimplified(transcription.text || "");
          results[videoIndex] = `视频${videoIndex + 1}：（${simplified || "未识别到清晰语音"}）`;
          if (run.timelineOutputPath) {
            timelineResults[videoIndex] = formatTimelineResult(videoIndex, transcription);
          }
          recovered += 1;
        } catch (error) {
          remainingFailures.push(videoIndex);
          const message = error instanceof Error ? error.message : "识别失败";
          results[videoIndex] = `视频${videoIndex + 1}：（识别失败：${message}）`;
          if (run.timelineOutputPath) {
            timelineResults[videoIndex] = `视频${videoIndex + 1}：\r\n（时间轴生成失败：${message}）`;
          }
        } finally {
          writeTranscriptionResults(run.outputPath, results);
          if (run.timelineOutputPath) {
            writeTranscriptionResults(run.timelineOutputPath, timelineResults);
          }
        }
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }

    run.results = results;
    run.timelineResults = timelineResults;
    run.failedIndexes = remainingFailures;
    const completed = run.videos.length - remainingFailures.length;
    const failed = remainingFailures.length;
    this.emit({
      phase: "done",
      progress: 100,
      message: `失败任务重试完成：恢复 ${recovered} 个，仍失败 ${failed} 个，用时：${formatDuration(Date.now() - startedAt)}`,
      currentIndex: run.videos.length,
      total: run.videos.length,
      outputPath: run.outputPath
    });

    return {
      outputPath: run.outputPath,
      timelineOutputPath: run.timelineOutputPath,
      total: run.videos.length,
      completed,
      failed
    };
  }

  private async transcribeCloudVideoWithRetry(options: {
    apiKey: string;
    ffmpegPath: string;
    videoPath: string;
    tempDir: string;
    videoIndex: number;
    eventIndex: number;
    eventTotal: number;
    outputPath: string;
    includeTimestamps: boolean;
    onProgress: ProgressCallback;
    label: string;
  }): Promise<CloudTranscription> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= CLOUD_MAX_ATTEMPTS; attempt += 1) {
      try {
        const audio = await extractAudioForCloud(
          options.ffmpegPath,
          options.videoPath,
          options.tempDir,
          options.videoIndex
        );
        const audioBuffer = fs.readFileSync(audio.path);
        if (audioBuffer.byteLength > MAX_CLOUD_AUDIO_BYTES) {
          throw new Error("提取后的音频超过 95MB，请先拆分较长视频后再试");
        }

        return await transcribeDoubaoAudio({
          apiKey: options.apiKey,
          audio: audioBuffer,
          format: audio.format,
          includeTimestamps: options.includeTimestamps,
          onStatus: (status) => {
            options.onProgress({
              phase: "transcribing",
              progress: Math.min(99, Math.round(((options.eventIndex - 0.5) / options.eventTotal) * 100)),
              message: `${options.label}：${status}${attempt > 1 ? `（第 ${attempt} 次尝试）` : ""}`,
              currentIndex: options.eventIndex,
              total: options.eventTotal,
              outputPath: options.outputPath
            });
          }
        });
      } catch (error) {
        lastError = error;
        if (attempt >= CLOUD_MAX_ATTEMPTS) {
          break;
        }
        options.onProgress({
          phase: "transcribing",
          progress: Math.min(99, Math.round(((options.eventIndex - 0.5) / options.eventTotal) * 100)),
          message: `${options.label}失败，${Math.round(CLOUD_RETRY_DELAY_MS / 1000)} 秒后自动重试 ${attempt} / ${CLOUD_MAX_ATTEMPTS - 1}`,
          currentIndex: options.eventIndex,
          total: options.eventTotal,
          outputPath: options.outputPath
        });
        await delay(CLOUD_RETRY_DELAY_MS);
      }
    }

    throw lastError instanceof Error ? lastError : new Error("云端识别失败");
  }

  private async confirmCloudUsage(videos: string[]): Promise<boolean> {
    this.emit({
      phase: "scanning",
      progress: 1,
      message: `正在统计 ${videos.length} 个视频的总时长`,
      currentIndex: 0,
      total: videos.length
    });
    const totalDurationSeconds = await calculateTotalDuration(getFfmpegPath(), videos);
    const durationText =
      totalDurationSeconds > 0
        ? `${formatDuration(totalDurationSeconds * 1000)}（约 ${(totalDurationSeconds / 60).toFixed(1)} 分钟）`
        : "未能读取，请确认视频可以正常播放";
    const result = await dialog.showMessageBox(this.window, {
      type: "question",
      title: "确认云端识别用量",
      message: `本次共选择 ${videos.length} 个视频`,
      detail: `视频总时长：${durationText}\n\n云端语音识别会按音频时长消耗 API 额度。确认后才会开始提取和上传音频。`,
      buttons: ["开始转换", "取消"],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    return result.response === 0;
  }

  private emit(event: TranscriptionEvent): void {
    if (this.window.isDestroyed() || this.window.webContents.isDestroyed()) {
      return;
    }
    this.window.webContents.send("transcription:event", event);
  }
}

function getThreadCount(): number {
  return Math.max(2, Math.min(4, os.cpus().length - 1));
}

function formatDuration(durationMs: number): string {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}小时${minutes}分${seconds}秒`;
  }
  if (minutes > 0) {
    return `${minutes}分${seconds}秒`;
  }
  return `${seconds}秒`;
}

function safeTextFileName(fileName: string): string {
  const cleaned = fileName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "视频转文本结果.txt";
  return cleaned.toLowerCase().endsWith(".txt") ? cleaned : `${cleaned}.txt`;
}

function buildTimelineOutputPath(outputPath: string): string {
  const extension = path.extname(outputPath);
  const baseName = path.basename(outputPath, extension);
  return path.join(path.dirname(outputPath), `${baseName}-时间轴${extension || ".txt"}`);
}

function formatTimelineResult(videoIndex: number, transcription: CloudTranscription): string {
  const lines = transcription.utterances.map((utterance) => {
    const text = toSimplified(utterance.text || "");
    return `[${formatTimestamp(utterance.startTime)} - ${formatTimestamp(utterance.endTime)}] ${text}`;
  });
  return `视频${videoIndex + 1}：\r\n${lines.length > 0 ? lines.join("\r\n") : "（接口未返回时间轴分句）"}`;
}

function formatTimestamp(milliseconds: number): string {
  const safeMilliseconds = Math.max(0, Math.round(milliseconds));
  const hours = Math.floor(safeMilliseconds / 3_600_000);
  const minutes = Math.floor((safeMilliseconds % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMilliseconds % 60_000) / 1000);
  const millis = safeMilliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

async function extractAudioForCloud(
  ffmpegPath: string,
  videoPath: string,
  tempDir: string,
  index: number
): Promise<{ path: string; format: CloudAudioFormat }> {
  const baseName = String(index + 1).padStart(4, "0");
  const mp3Path = path.join(tempDir, `${baseName}.mp3`);
  try {
    await runProcess(ffmpegPath, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      videoPath,
      "-vn",
      "-ar",
      "16000",
      "-ac",
      "1",
      "-b:a",
      "48k",
      "-codec:a",
      "libmp3lame",
      mp3Path
    ]);
    return { path: mp3Path, format: "mp3" };
  } catch {
    const wavPath = path.join(tempDir, `${baseName}.wav`);
    await runProcess(ffmpegPath, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      videoPath,
      "-vn",
      "-ar",
      "16000",
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      wavPath
    ]);
    return { path: wavPath, format: "wav" };
  }
}

function findVideoFiles(folderPath: string): string[] {
  const result: string[] = [];
  const visit = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
        continue;
      }
      if (entry.isFile() && VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        result.push(fullPath);
      }
    }
  };
  visit(folderPath);
  return sortVideoPaths(result);
}

function sortVideoPaths(videos: string[]): string[] {
  return [...new Set(videos)].sort((a, b) => a.localeCompare(b, "zh-Hans-CN", { numeric: true, sensitivity: "base" }));
}

function writeTranscriptionResults(outputPath: string, results: string[]): void {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `\uFEFF${results.filter(Boolean).join("\r\n\r\n")}`, "utf8");
}

function loadTranscriptionResults(outputPath: string, fallback: string[]): string[] {
  const results = [...fallback];
  if (!fs.existsSync(outputPath)) {
    return results;
  }
  try {
    const blocks = fs
      .readFileSync(outputPath, "utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n\s*\r?\n/)
      .map((block) => block.trim())
      .filter(Boolean);
    for (const block of blocks) {
      const match = block.match(/^视频(\d+)：/);
      const index = match ? Number(match[1]) - 1 : -1;
      if (index >= 0 && index < results.length) {
        results[index] = block;
      }
    }
  } catch {
    // Fall back to the in-memory copy if the file is temporarily locked.
  }
  return results;
}

function cloudRunKey(outputPath: string): string {
  const resolved = path.resolve(outputPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function calculateTotalDuration(ffmpegPath: string, videos: string[]): Promise<number> {
  let totalSeconds = 0;
  for (let index = 0; index < videos.length; index += DURATION_PROBE_BATCH_SIZE) {
    const batch = videos.slice(index, index + DURATION_PROBE_BATCH_SIZE);
    const durations = await Promise.all(batch.map((videoPath) => probeVideoDuration(ffmpegPath, videoPath)));
    totalSeconds += durations.reduce((sum, duration) => sum + duration, 0);
  }
  return totalSeconds;
}

function probeVideoDuration(ffmpegPath: string, videoPath: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath, ["-hide_banner", "-i", videoPath], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const finish = () => {
      const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
      if (!match) {
        resolve(0);
        return;
      }
      resolve(Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]));
    };
    child.on("error", () => resolve(0));
    child.on("close", finish);
  });
}

function delay(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function extractSenseVoiceTexts(output: string, expectedCount: number): string[] {
  const texts: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed) as { text?: unknown };
      if (typeof parsed.text === "string") {
        texts.push(parsed.text.replace(/\s+/g, " ").trim());
      }
    } catch {
      // Keep scanning; sherpa also prints diagnostic lines.
    }
  }
  if (texts.length === 0) {
    return [];
  }
  if (texts.length >= expectedCount) {
    return texts.slice(0, expectedCount);
  }
  return [...texts, ...Array(expectedCount - texts.length).fill("")];
}

function runProcess(command: string, args: string[], cwd?: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error((stderr || stdout).replace(/\s+/g, " ").trim().slice(0, 180) || `进程退出码 ${code}`));
    });
  });
}
