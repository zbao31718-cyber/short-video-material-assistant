import { randomUUID } from "node:crypto";

const SUBMIT_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit";
const QUERY_URL = "https://openspeech.bytedance.com/api/v3/auc/bigmodel/query";
const RESOURCE_ID = "volc.seedasr.auc";
const SUCCESS_CODE = "20000000";
const PROCESSING_CODES = new Set(["20000001", "20000002"]);
const REQUEST_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 3500;
const MAX_POLLS = 240;

export type CloudAudioFormat = "mp3" | "wav" | "m4a";

export interface CloudTranscribeOptions {
  apiKey: string;
  audio: Buffer;
  format: CloudAudioFormat;
  includeTimestamps?: boolean;
  onStatus?: (message: string) => void;
}

export interface CloudUtterance {
  startTime: number;
  endTime: number;
  text: string;
}

export interface CloudTranscription {
  text: string;
  utterances: CloudUtterance[];
}

interface SubmitResult {
  taskId: string;
  logId: string;
}

interface QueryResult {
  done: boolean;
  transcription?: CloudTranscription;
}

export async function validateDoubaoAsrConnection(apiKey: string): Promise<void> {
  const normalizedKey = normalizeApiKey(apiKey);
  await submitTask({
    apiKey: normalizedKey,
    audio: createSilentWav(),
    format: "wav"
  });
}

export async function transcribeDoubaoAudio(options: CloudTranscribeOptions): Promise<CloudTranscription> {
  const apiKey = normalizeApiKey(options.apiKey);
  const submitted = await submitTask({
    apiKey,
    audio: options.audio,
    format: options.format,
    includeTimestamps: options.includeTimestamps
  });
  options.onStatus?.("任务已提交，等待云端返回结果");

  for (let pollIndex = 0; pollIndex < MAX_POLLS; pollIndex += 1) {
    await delay(POLL_INTERVAL_MS);
    const queried = await queryTask(apiKey, submitted.taskId, submitted.logId);
    if (queried.done) {
      return queried.transcription || { text: "", utterances: [] };
    }
    options.onStatus?.(`云端识别中，已等待 ${Math.round(((pollIndex + 1) * POLL_INTERVAL_MS) / 1000)} 秒`);
  }

  throw new Error("云端识别等待超时，请稍后重试");
}

async function submitTask(options: {
  apiKey: string;
  audio: Buffer;
  format: CloudAudioFormat;
  includeTimestamps?: boolean;
}): Promise<SubmitResult> {
  const taskId = randomUUID();
  const response = await postJson(
    SUBMIT_URL,
    {
      "Content-Type": "application/json",
      "X-Api-Key": options.apiKey,
      "X-Api-Resource-Id": RESOURCE_ID,
      "X-Api-Request-Id": taskId,
      "X-Api-Sequence": "-1"
    },
    {
      user: {
        uid: "short-video-material-assistant"
      },
      audio: {
        data: options.audio.toString("base64"),
        format: options.format
      },
      request: {
        model_name: "bigmodel",
        enable_itn: true,
        enable_punc: true,
        enable_ddc: false,
        enable_speaker_info: false,
        enable_channel_split: false,
        show_utterances: Boolean(options.includeTimestamps),
        vad_segment: false,
        sensitive_words_filter: ""
      }
    }
  );
  const statusCode = getStatusCode(response);
  if (statusCode !== SUCCESS_CODE) {
    throw await makeApiError("云端连接失败", response);
  }
  return {
    taskId,
    logId: response.headers.get("X-Tt-Logid") || ""
  };
}

async function queryTask(apiKey: string, taskId: string, logId: string): Promise<QueryResult> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-Key": apiKey,
    "X-Api-Resource-Id": RESOURCE_ID,
    "X-Api-Request-Id": taskId
  };
  if (logId) {
    headers["X-Tt-Logid"] = logId;
  }

  const response = await postJson(QUERY_URL, headers, {});
  const body = await readJson(response);
  const statusCode = getStatusCode(response, body);
  if (statusCode === SUCCESS_CODE) {
    return {
      done: true,
      transcription: extractTranscription(body)
    };
  }
  if (PROCESSING_CODES.has(statusCode)) {
    return { done: false };
  }
  throw await makeApiError("云端识别失败", response, body);
}

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("请求云端超时，请检查网络后重试");
    }
    throw new Error(error instanceof Error ? `连接云端失败：${error.message}` : "连接云端失败");
  } finally {
    clearTimeout(timer);
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

function getStatusCode(response: Response, body?: unknown): string {
  const bodyCode = getNestedValue(body, ["header", "code"]);
  if (typeof bodyCode === "number" || typeof bodyCode === "string") {
    return String(bodyCode);
  }
  return response.headers.get("X-Api-Status-Code") || "";
}

function extractTranscription(body: unknown): CloudTranscription {
  const text = getNestedValue(body, ["result", "text"]);
  const rawUtterances = getNestedValue(body, ["result", "utterances"]);
  const utterances: CloudUtterance[] = [];
  if (Array.isArray(rawUtterances)) {
    for (const item of rawUtterances) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const record = item as Record<string, unknown>;
      const utteranceText = typeof record.text === "string" ? record.text.replace(/\s+/g, " ").trim() : "";
      const startTime = Number(record.start_time);
      const endTime = Number(record.end_time);
      if (utteranceText && Number.isFinite(startTime) && Number.isFinite(endTime)) {
        utterances.push({ startTime, endTime, text: utteranceText });
      }
    }
  }
  return {
    text: typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "",
    utterances
  };
}

async function makeApiError(label: string, response: Response, parsedBody?: unknown): Promise<Error> {
  const message =
    response.headers.get("X-Api-Message") ||
    getBodyMessage(parsedBody) ||
    (parsedBody ? "" : getBodyMessage(await readJson(response))) ||
    response.statusText ||
    `状态码 ${response.status}`;
  return new Error(`${label}：${message}`);
}

function getBodyMessage(body: unknown): string {
  const message = getNestedValue(body, ["header", "message"]) || getNestedValue(body, ["message"]) || getNestedValue(body, ["raw"]);
  return typeof message === "string" ? message.slice(0, 180) : "";
}

function getNestedValue(value: unknown, path: string[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (!current || typeof current !== "object" || !(key in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function normalizeApiKey(apiKey: string): string {
  const normalized = apiKey.trim();
  if (!normalized) {
    throw new Error("请先输入云端算力 API Key");
  }
  return normalized;
}

function createSilentWav(): Buffer {
  const sampleRate = 16000;
  const durationSeconds = 0.25;
  const sampleCount = Math.floor(sampleRate * durationSeconds);
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
