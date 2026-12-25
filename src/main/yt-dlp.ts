import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { app, session } from "electron";
import type { ParsedShare, Platform } from "../shared/types.js";
import { getChromeUserAgent } from "./browser-env.js";
import { getFfmpegPath, getYtDlpPath } from "./native-tools.js";

interface YtDlpFormat {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
  filesize?: number;
  filesize_approx?: number;
  format_note?: string;
  http_headers?: Record<string, string>;
  cookies?: string;
}

interface YtDlpInfo {
  id?: string;
  webpage_url?: string;
  original_url?: string;
  extractor_key?: string;
  title?: string;
  description?: string;
  uploader?: string;
  uploader_id?: string;
  thumbnail?: string;
  url?: string;
  formats?: YtDlpFormat[];
  thumbnails?: Array<{ url?: string; width?: number; height?: number }>;
  http_headers?: Record<string, string>;
}

interface YtDlpResult {
  info?: YtDlpInfo;
  warnings: string[];
}

const BROWSERS = ["edge", "chrome"] as const;

export async function parseWithYtDlp(sourceUrl: string): Promise<ParsedShare | undefined> {
  const errors: string[] = [];
  const sessionCookieFile = await exportSessionCookies().catch(() => undefined);

  if (sessionCookieFile) {
    const result = await dumpInfo(sourceUrl, { cookieFile: sessionCookieFile });
    if (result.info) {
      return mapInfo(sourceUrl, result.info, result.warnings);
    }
    errors.push(...result.warnings);
  }

  for (const browser of BROWSERS) {
    const result = await dumpInfo(sourceUrl, { browser });
    if (result.info) {
      return mapInfo(sourceUrl, result.info, result.warnings);
    }
    errors.push(...result.warnings);
  }

  const result = await dumpInfo(sourceUrl, {});
  if (result.info) {
    return mapInfo(sourceUrl, result.info, result.warnings);
  }

  return {
    id: fallbackId(sourceUrl),
    platform: detectPlatform(sourceUrl),
    sourceUrl,
    resolvedUrl: sourceUrl,
    title: "未命名作品",
    description: "未能解析到作品信息",
    warnings: normalizeWarnings([...errors, ...result.warnings])
  };
}

export async function downloadWithYtDlp(
  sourceUrl: string,
  filePath: string,
  onProgress: (ratio: number) => void,
  signal: AbortSignal
): Promise<void> {
  const sessionCookieFile = await exportSessionCookies().catch(() => undefined);
  const attempts: Array<{ cookieFile?: string }> = [{}];
  if (sessionCookieFile) {
    attempts.push({ cookieFile: sessionCookieFile });
  }

  let lastError = "";
  for (const attempt of attempts) {
    if (signal.aborted) {
      throw new Error("已停止");
    }

    fs.rmSync(filePath, { force: true });
    const args = [
      "--no-playlist",
      "--no-check-certificates",
      "--no-part",
      "--no-update",
      "--force-overwrites",
      "--newline",
      "--ffmpeg-location",
      getFfmpegPath(),
      "--format",
      "bestvideo*+bestaudio/best",
      "--merge-output-format",
      "mp4",
      "--output",
      filePath
    ];

    if (attempt.cookieFile) {
      args.push("--cookies", attempt.cookieFile);
    }
    args.push(sourceUrl);

    const result = await runYtDlpDownload(args, onProgress, signal);
    if (result.aborted) {
      fs.rmSync(filePath, { force: true });
      throw new Error("已停止");
    }
    if (result.code === 0 && fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
      onProgress(1);
      return;
    }

    fs.rmSync(filePath, { force: true });
    lastError = result.stderr || result.stdout || lastError;
  }

  throw new Error(`TikTok 下载失败：${compactYtDlpError(lastError)}`);
}

function mapInfo(sourceUrl: string, info: YtDlpInfo, warnings: string[]): ParsedShare {
  const title = cleanText(info.title || info.description || "未命名作品");
  const bestFormat = selectBestFormat(info);
  const thumbnail = selectBestThumbnail(info);
  const resolvedUrl = info.webpage_url || info.original_url || sourceUrl;

  return {
    id: info.id || fallbackId(resolvedUrl),
    platform: detectPlatform(`${resolvedUrl} ${info.extractor_key || ""}`),
    sourceUrl,
    resolvedUrl,
    awemeId: info.id,
    title,
    description: cleanText(info.description || title),
    author: cleanText(info.uploader || info.uploader_id || ""),
    coverUrl: thumbnail,
    musicUrl: undefined,
    videoUrl: bestFormat?.url || info.url,
    downloadHeaders: buildDownloadHeaders(bestFormat, info),
    warnings: normalizeWarnings(warnings)
  };
}

function buildDownloadHeaders(format: YtDlpFormat | undefined, info: YtDlpInfo): Record<string, string> | undefined {
  const sourceHeaders = { ...(info.http_headers || {}), ...(format?.http_headers || {}) };
  const headers: Record<string, string> = {};

  for (const name of ["User-Agent", "Accept", "Accept-Language", "Referer", "Origin"]) {
    const value = readHeader(sourceHeaders, name);
    if (value) {
      headers[name] = value;
    }
  }

  const cookieHeader = cookieHeaderFromYtDlp(format?.cookies);
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }

  return Object.keys(headers).length > 0 ? headers : undefined;
}

function readHeader(headers: Record<string, string>, targetName: string): string | undefined {
  const entry = Object.entries(headers).find(([name]) => name.toLowerCase() === targetName.toLowerCase());
  return entry?.[1]?.trim() || undefined;
}

function cookieHeaderFromYtDlp(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }

  const cookieAttributes = new Set(["domain", "path", "expires", "max-age", "samesite", "priority", "partitioned"]);
  const cookies = new Map<string, string>();

  for (const part of value.split(/;\s*/)) {
    const separator = part.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    if (!name || cookieAttributes.has(name.toLowerCase())) {
      continue;
    }
    cookies.set(name, part.slice(separator + 1).trim());
  }

  return cookies.size > 0 ? [...cookies].map(([name, cookieValue]) => `${name}=${cookieValue}`).join("; ") : undefined;
}

async function dumpInfo(
  sourceUrl: string,
  options: { browser?: (typeof BROWSERS)[number]; cookieFile?: string }
): Promise<YtDlpResult> {
  const args = [
    "--dump-json",
    "--no-playlist",
    "--skip-download",
    "--no-check-certificate",
    "--user-agent",
    getChromeUserAgent()
  ];

  if (options.cookieFile) {
    args.push("--cookies", options.cookieFile);
  } else if (options.browser) {
    args.push("--cookies-from-browser", options.browser);
  }

  args.push(sourceUrl);

  const result = await runYtDlp(args);
  if (result.code !== 0) {
    return { warnings: [friendlyYtDlpError(result.stderr, sourceUrl, options.browser, Boolean(options.cookieFile))] };
  }

  const jsonLine = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse()
    .find((line) => line.startsWith("{") && line.endsWith("}"));

  if (!jsonLine) {
    return {
      warnings: [options.browser ? `${options.browser} 授权解析没有返回作品数据。` : "授权解析没有返回作品数据。"]
    };
  }

  try {
    return { info: JSON.parse(jsonLine) as YtDlpInfo, warnings: [] };
  } catch {
    return { warnings: ["解析引擎返回的数据格式异常。"] };
  }
}

async function exportSessionCookies(): Promise<string | undefined> {
  const cookies = await session.defaultSession.cookies.get({});
  const usefulCookies = cookies.filter((cookie) => cookie.domain && /douyin|tiktok|byte|xiaohongshu|xhs/i.test(cookie.domain));
  if (usefulCookies.length === 0) {
    return undefined;
  }

  const cookiePath = path.join(app.getPath("userData"), "browser-auth-cookies.txt");
  const lines = [
    "# Netscape HTTP Cookie File",
    "# Generated locally by Short Video Collection Assistant. Do not share this file."
  ];

  for (const cookie of usefulCookies) {
    if (!cookie.domain) {
      continue;
    }
    const domain = cookie.domain.startsWith(".") ? cookie.domain : `.${cookie.domain}`;
    const includeSubdomains = domain.startsWith(".") ? "TRUE" : "FALSE";
    const pathValue = cookie.path || "/";
    const secure = cookie.secure ? "TRUE" : "FALSE";
    const expiry = cookie.expirationDate ? Math.floor(cookie.expirationDate).toString() : "0";
    lines.push(
      [domain, includeSubdomains, pathValue, secure, expiry, sanitizeCookiePart(cookie.name), sanitizeCookiePart(cookie.value)].join(
        "\t"
      )
    );
  }

  fs.writeFileSync(cookiePath, `${lines.join("\n")}\n`, "utf8");
  return cookiePath;
}

function runYtDlp(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(getYtDlpPath(), args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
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
    child.on("error", (error) => {
      resolve({ code: 1, stdout, stderr: error.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function runYtDlpDownload(
  args: string[],
  onProgress: (ratio: number) => void,
  signal: AbortSignal
): Promise<{ code: number; stdout: string; stderr: string; aborted: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(getYtDlpPath(), args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let pending = "";
    let settled = false;

    const finish = (code: number, aborted: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener("abort", abort);
      resolve({ code, stdout, stderr, aborted });
    };
    const abort = () => {
      child.kill();
      finish(1, true);
    };
    const readProgress = (text: string) => {
      pending += text;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || "";
      for (const line of lines) {
        const match = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/i);
        if (match) {
          onProgress(Math.min(Number(match[1]) / 100, 0.99));
        }
      }
    };

    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      readProgress(chunk);
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      stderr = error.message;
      finish(1, false);
    });
    child.on("close", (code) => {
      finish(code ?? 1, signal.aborted);
    });
  });
}

function selectBestFormat(info: YtDlpInfo): YtDlpFormat | undefined {
  return info.formats
    ?.filter((format) => format.url && format.vcodec !== "none")
    .sort((a, b) => formatScore(b) - formatScore(a))[0];
}

function formatScore(format: YtDlpFormat): number {
  const pixels = (format.width || 0) * (format.height || 0);
  const size = format.filesize || format.filesize_approx || 0;
  return pixels + size / 1000 + (format.ext === "mp4" ? 10_000 : 0) + (format.acodec !== "none" ? 5_000 : 0);
}

function selectBestThumbnail(info: YtDlpInfo): string | undefined {
  return (
    info.thumbnails
      ?.filter((thumbnail) => thumbnail.url)
      .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0]?.url || info.thumbnail
  );
}

function detectPlatform(value: string): Platform {
  const normalized = value.toLowerCase();
  if (normalized.includes("douyin")) {
    return "douyin";
  }
  if (normalized.includes("tiktok")) {
    return "tiktok";
  }
  if (normalized.includes("xiaohongshu") || normalized.includes("xhslink")) {
    return "xiaohongshu";
  }
  return "unknown";
}

function fallbackId(input: string): string {
  const match = input.match(/video\/(\d+)/);
  return match?.[1] || Buffer.from(input).toString("base64url").slice(0, 16);
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeWarnings(warnings: string[]): string[] {
  return [...new Set(warnings.filter(Boolean))].slice(0, 3);
}

function sanitizeCookiePart(value: string): string {
  return value.replace(/[\t\r\n]/g, "");
}

function friendlyYtDlpError(
  stderr: string,
  sourceUrl: string,
  browser?: string,
  sessionCookies = false
): string {
  const compact = stderr.replace(/\s+/g, " ").trim();
  if (/Fresh cookies/i.test(compact)) {
    if (/tiktok\.com/i.test(sourceUrl)) {
      return "TikTok 要求登录授权。请先用 Edge 或 Chrome 打开 tiktok.com 并登录，然后关闭浏览器后重试。";
    }
    if (sessionCookies) {
      return "软件内授权已过期或不足。请点击右上角「设置」→「平台授权」→「抖音授权」，在打开的窗口里访问或登录抖音后再重试。";
    }
    return "抖音要求浏览器授权。请先用 Edge 或 Chrome 打开一次 douyin.com，必要时登录后再重试。";
  }
  if (/Could not copy .*cookie database|could not find .*cookies database|Failed to decrypt with DPAPI/i.test(compact)) {
    const label = browser === "edge" ? "Edge" : browser === "chrome" ? "Chrome" : "浏览器";
    return `${label} 授权读取失败。请关闭浏览器窗口后重试，或先用浏览器打开一次抖音。`;
  }
  if (/Unsupported URL/i.test(compact)) {
    return "当前链接暂不支持，请确认分享链接来自受支持的短视频平台。";
  }
  return compact.slice(0, 180) || "解析引擎执行失败。";
}

function compactYtDlpError(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  const match = compact.match(/ERROR:\s*(.+)$/i);
  return (match?.[1] || compact || "下载引擎没有返回具体原因").slice(0, 220);
}
