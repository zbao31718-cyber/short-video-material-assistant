import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { app } from "electron";
import type {
  CopywritingOptions,
  CopywritingResult,
  DownloadOptions,
  LibraryInfo,
  TranscriptionMode,
  TranscriptionResult
} from "../shared/types.js";
import type { DownloadManager } from "./download-manager.js";
import type { TranscriptionManager } from "./transcription-manager.js";
import { hasSavedCloudApiKey } from "./secure-settings.js";
import { getWeixinAuthStatus } from "./weixin-sph.js";

const BRIDGE_INFO_FILE = "agent-bridge.json";
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_TEXT_PREVIEW_CHARS = 60_000;
const BACKGROUND_IDLE_MS = 15 * 60 * 1000;

export interface AgentBridgeDeps {
  getDownloadManager: () => DownloadManager;
  getTranscriptionManager: () => TranscriptionManager;
  resolveCloudOptions: <T extends { apiKey?: string; exportTimeline?: boolean }>(
    mode: TranscriptionMode | undefined,
    options?: T
  ) => T | undefined;
  extractCopywriting: (
    text: string,
    mode?: TranscriptionMode,
    options?: CopywritingOptions
  ) => Promise<CopywritingResult>;
  openAuthWindow: (platform: "douyin" | "weixin") => Promise<void>;
  isBackgroundMode: () => boolean;
  requestQuit: () => void;
}

interface BridgeFileRecord {
  port?: number;
  token?: string;
  pid?: number;
  version: string;
  background?: boolean;
  executablePath?: string;
  startedAt?: string;
}

export class AgentBridgeServer {
  private server?: http.Server;
  private readonly token = crypto.randomBytes(32).toString("hex");
  private port = 0;
  private activeRequests = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly deps: AgentBridgeDeps) {}

  async start(): Promise<void> {
    if (this.server) {
      return;
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("本机智能体桥接服务启动失败");
    }

    this.server = server;
    this.port = address.port;
    this.writeBridgeInfo(true);
    this.refreshIdleTimer();
  }

  stop(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (this.server) {
      this.server.close();
      this.server = undefined;
    }
    this.port = 0;
    this.writeBridgeInfo(false);
  }

  onForegroundRestored(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (this.server && this.port > 0) {
      this.writeBridgeInfo(true);
    }
  }

  private refreshIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (!this.deps.isBackgroundMode() || this.activeRequests > 0) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      if (this.deps.isBackgroundMode() && this.activeRequests === 0) {
        this.deps.requestQuit();
      }
    }, BACKGROUND_IDLE_MS);
  }

  private writeBridgeInfo(running: boolean): void {
    try {
      const filePath = path.join(app.getPath("userData"), BRIDGE_INFO_FILE);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const executablePath = app.isPackaged ? process.execPath : readExistingExecutablePath(filePath);
      const payload: BridgeFileRecord = running
        ? {
            port: this.port,
            token: this.token,
            pid: process.pid,
            version: app.getVersion(),
            background: this.deps.isBackgroundMode(),
            executablePath,
            startedAt: new Date().toISOString()
          }
        : {
            version: app.getVersion(),
            executablePath
          };
      fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {
      // Never block app startup/shutdown if userData write fails.
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // Reject browser cross-origin requests as defense-in-depth against local CSRF.
    if (req.headers.origin) {
      sendJson(res, 403, { ok: false, error: "Forbidden cross-origin request" });
      return;
    }

    if (!this.isAuthorized(req)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    this.activeRequests += 1;
    this.refreshIdleTimer();

    try {
      const method = (req.method || "GET").toUpperCase();
      const requestUrl = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = requestUrl.pathname;

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          version: app.getVersion(),
          pid: process.pid,
          background: this.deps.isBackgroundMode()
        });
        return;
      }

      if (method === "GET" && pathname === "/api/status") {
        const downloadManager = this.deps.getDownloadManager();
        const library: LibraryInfo = downloadManager.getLibraryInfo();
        const weixinAuth = await getWeixinAuthStatus().catch(() => ({ loggedIn: false }));
        sendJson(res, 200, {
          ok: true,
          version: app.getVersion(),
          background: this.deps.isBackgroundMode(),
          library,
          weixinAuthLoggedIn: weixinAuth.loggedIn,
          cloudAsrKeySaved: hasSavedCloudApiKey()
        });
        return;
      }

      if (method === "POST" && pathname === "/api/download") {
        const body = await readJsonBody(req);
        const text = readString(body.text);
        if (!text) {
          sendJson(res, 400, { ok: false, error: "参数 text 不能为空，请提供一条或多条分享文案/链接" });
          return;
        }
        const options: DownloadOptions = {
          video: body.video !== false,
          cover: body.cover === true,
          music: body.music === true
        };
        const subfolder = readOptionalString(body.subfolder);
        const result = await this.deps.getDownloadManager().downloadBatchAndWait(text, options, subfolder);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === "POST" && pathname === "/api/copywriting") {
        const body = await readJsonBody(req);
        const text = readString(body.text);
        if (!text) {
          sendJson(res, 400, { ok: false, error: "参数 text 不能为空，请提供一条或多条分享文案/链接" });
          return;
        }
        const mode: TranscriptionMode = body.mode === "cloud" ? "cloud" : "local";
        const options: CopywritingOptions = {
          keepSourceVideo: body.keepSourceVideo === true,
          exportTimeline: mode === "cloud" && body.exportTimeline === true
        };
        const result = await this.deps.extractCopywriting(text, mode, options);
        const transcript = readTextPreview(result.outputPath);
        const timeline = result.timelineOutputPath ? readTextPreview(result.timelineOutputPath) : undefined;
        sendJson(res, 200, {
          ok: true,
          mode,
          ...result,
          transcriptText: transcript.text,
          transcriptTruncated: transcript.truncated,
          timelineText: timeline?.text,
          timelineTruncated: timeline?.truncated
        });
        return;
      }

      if (method === "POST" && pathname === "/api/transcribe") {
        const body = await readJsonBody(req);
        const rawPaths = Array.isArray(body.paths)
          ? body.paths.filter((item): item is string => typeof item === "string")
          : typeof body.path === "string"
            ? [body.path]
            : [];
        if (rawPaths.length === 0) {
          sendJson(res, 400, { ok: false, error: "参数 paths 不能为空，请提供本机视频文件或文件夹绝对路径" });
          return;
        }
        const mode: TranscriptionMode = body.mode === "cloud" ? "cloud" : "local";
        const options = this.deps.resolveCloudOptions(mode, {
          exportTimeline: mode === "cloud" && body.exportTimeline === true
        });
        const outputFileName = readOptionalString(body.outputFileName);
        const result: TranscriptionResult = await this.deps
          .getTranscriptionManager()
          .transcribeExistingPaths(rawPaths, mode, options, undefined, outputFileName);
        const transcript = readTextPreview(result.outputPath);
        const timeline = result.timelineOutputPath ? readTextPreview(result.timelineOutputPath) : undefined;
        sendJson(res, 200, {
          ok: true,
          mode,
          ...result,
          transcriptText: transcript.text,
          transcriptTruncated: transcript.truncated,
          timelineText: timeline?.text,
          timelineTruncated: timeline?.truncated
        });
        return;
      }

      if (method === "POST" && pathname === "/api/open-auth") {
        const body = await readJsonBody(req);
        const platform = body.platform === "weixin" ? "weixin" : body.platform === "douyin" ? "douyin" : undefined;
        if (!platform) {
          sendJson(res, 400, { ok: false, error: "参数 platform 必须为 douyin 或 weixin" });
          return;
        }
        await this.deps.openAuthWindow(platform);
        sendJson(res, 200, {
          ok: true,
          platform,
          message:
            platform === "weixin"
              ? "已打开微信视频号授权窗口（腾讯元宝），请让用户在窗口中完成登录后重试。"
              : "已打开抖音授权窗口，请让用户在窗口中完成登录后重试。"
        });
        return;
      }

      if (method === "POST" && pathname === "/api/shutdown") {
        if (!this.deps.isBackgroundMode()) {
          sendJson(res, 409, { ok: false, error: "当前软件处于前台界面模式，不接受远程退出" });
          return;
        }
        sendJson(res, 200, { ok: true, message: "正在退出后台桥接进程" });
        setTimeout(() => this.deps.requestQuit(), 150);
        return;
      }

      sendJson(res, 404, { ok: false, error: "Not Found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "请求处理失败";
      sendJson(res, 500, { ok: false, error: message });
    } finally {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
      this.refreshIdleTimer();
    }
  }

  private isAuthorized(req: http.IncomingMessage): boolean {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      return false;
    }
    const supplied = Buffer.from(authHeader.slice("Bearer ".length).trim(), "utf8");
    const expected = Buffer.from(this.token, "utf8");
    if (supplied.length !== expected.length) {
      return false;
    }
    return crypto.timingSafeEqual(supplied, expected);
  }
}

function readExistingExecutablePath(filePath: string): string | undefined {
  try {
    if (!fs.existsSync(filePath)) {
      return undefined;
    }
    const existing = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<BridgeFileRecord>;
    return typeof existing.executablePath === "string" && fs.existsSync(existing.executablePath)
      ? existing.executablePath
      : undefined;
  } catch {
    return undefined;
  }
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("请求体必须是 JSON 对象"));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new Error("请求体不是合法的 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  if (res.writableEnded) {
    return;
  }
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
    "Cache-Control": "no-store"
  });
  res.end(json);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readOptionalString(value: unknown): string | undefined {
  const trimmed = readString(value);
  return trimmed || undefined;
}

function readTextPreview(filePath: string): { text: string; truncated: boolean } {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return { text: "", truncated: false };
    }
    const content = fs.readFileSync(filePath, "utf8");
    if (content.length <= MAX_TEXT_PREVIEW_CHARS) {
      return { text: content, truncated: false };
    }
    return {
      text: `${content.slice(0, MAX_TEXT_PREVIEW_CHARS)}\n\n[文本较长已截断，完整内容请查看本地文件：${filePath}]`,
      truncated: true
    };
  } catch {
    return { text: "", truncated: false };
  }
}
