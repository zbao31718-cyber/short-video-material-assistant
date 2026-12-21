#!/usr/bin/env node
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const SERVER_NAME = "short-video-material-assistant";
const SERVER_VERSION = "1.2.0";
const APP_DATA_FOLDER = "短视频采集助手";
const BRIDGE_INFO_FILE = "agent-bridge.json";
const STARTUP_WAIT_MS = 25_000;
const HEALTH_TIMEOUT_MS = 2_500;
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

const TOOLS = [
  {
    name: "get_assistant_status",
    description:
      "查询短视频采集助手的运行状态、素材库目录位置、微信视频号（腾讯元宝）是否已授权，以及豆包云端 API Key 是否已保存。不会返回任何敏感凭据原文。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: "download_videos",
    description:
      "从一条或多条分享文案/链接批量下载抖音、TikTok、小红书、微信视频号公开短视频到本地素材库，等待全部完成并返回保存路径、标题和成功/失败结果。",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "一条或多条短视频分享文案或 http/https 链接（多条可换行粘贴）。"
        },
        subfolder: {
          type: "string",
          description: "可选：保存到素材库 videos 下的自定义子文件夹名称。"
        },
        cover: {
          type: "boolean",
          description: "可选：是否同时下载封面图，默认 false。"
        },
        music: {
          type: "boolean",
          description: "可选：是否同时下载背景音频，默认 false。"
        }
      },
      required: ["text"],
      additionalProperties: false
    }
  },
  {
    name: "extract_copywriting",
    description:
      "传入一条或多条短视频分享文案/链接，自动下载视频并转写为简体中文 TXT 文案，直接返回提取出的文案全文及本地文件路径。默认使用免费的本地 SenseVoiceSmall 模型，仅在用户明确要求时使用云端豆包算力。",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "一条或多条短视频分享文案或 http/https 链接。"
        },
        mode: {
          type: "string",
          enum: ["local", "cloud"],
          description: "转写模式：local（默认，本地离线免费）或 cloud（豆包云端算力，需用户先配置 API Key）。"
        },
        keepSourceVideo: {
          type: "boolean",
          description: "是否保留下载的源视频，默认 false（仅保留文案 TXT）。"
        },
        exportTimeline: {
          type: "boolean",
          description: "是否同时导出带时间戳的 *-时间轴.txt（仅 cloud 模式生效，默认 false）。"
        }
      },
      required: ["text"],
      additionalProperties: false
    }
  },
  {
    name: "transcribe_local_media",
    description:
      "将本机已有的单个/多个视频文件或整个文件夹批量转写为简体中文 TXT 文案，并返回输出文件路径与文案内容。绝不删除用户原有视频。",
    inputSchema: {
      type: "object",
      properties: {
        paths: {
          type: "array",
          items: { type: "string" },
          description: "一个或多个本机视频文件或文件夹的绝对路径。"
        },
        mode: {
          type: "string",
          enum: ["local", "cloud"],
          description: "转写模式：local（默认，本地离线免费）或 cloud（豆包云端算力）。"
        },
        exportTimeline: {
          type: "boolean",
          description: "是否同时导出带时间戳的 *-时间轴.txt（仅 cloud 模式生效，默认 false）。"
        },
        outputFileName: {
          type: "string",
          description: "可选：自定义输出 TXT 文件名。"
        }
      },
      required: ["paths"],
      additionalProperties: false
    }
  },
  {
    name: "open_auth_window",
    description:
      "当抖音或微信视频号（腾讯元宝）尚未登录或授权过期时，弹出软件内置授权窗口供用户本人扫码登录。",
    inputSchema: {
      type: "object",
      properties: {
        platform: {
          type: "string",
          enum: ["douyin", "weixin"],
          description: "要打开授权窗口的平台：douyin（抖音）或 weixin（微信视频号 / 腾讯元宝）。"
        }
      },
      required: ["platform"],
      additionalProperties: false
    }
  }
];

let useContentLengthFraming = false;
let stdinBuffer = Buffer.alloc(0);

process.stdin.on("data", (chunk) => {
  stdinBuffer = Buffer.concat([stdinBuffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")]);
  processIncomingBuffer();
});

process.stdin.on("end", () => {
  process.exit(0);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

function processIncomingBuffer() {
  while (stdinBuffer.length > 0) {
    const leadingText = stdinBuffer.subarray(0, Math.min(stdinBuffer.length, 64)).toString("utf8");

    if (/^Content-Length:/i.test(leadingText)) {
      useContentLengthFraming = true;
      const headerEnd = stdinBuffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        return;
      }
      const headerStr = stdinBuffer.subarray(0, headerEnd).toString("utf8");
      const match = headerStr.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        stdinBuffer = stdinBuffer.subarray(headerEnd + 4);
        continue;
      }
      const contentLength = Number.parseInt(match[1], 10);
      const messageEnd = headerEnd + 4 + contentLength;
      if (stdinBuffer.length < messageEnd) {
        return;
      }
      const bodyStr = stdinBuffer.subarray(headerEnd + 4, messageEnd).toString("utf8");
      stdinBuffer = stdinBuffer.subarray(messageEnd);
      handleRawJsonMessage(bodyStr);
      continue;
    }

    const newlineIndex = stdinBuffer.indexOf(0x0a);
    if (newlineIndex === -1) {
      return;
    }
    const lineStr = stdinBuffer.subarray(0, newlineIndex).toString("utf8").trim();
    stdinBuffer = stdinBuffer.subarray(newlineIndex + 1);
    if (lineStr) {
      handleRawJsonMessage(lineStr);
    }
  }
}

function handleRawJsonMessage(rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch (error) {
    sendRpcMessage({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${error.message}` }
    });
    return;
  }

  void dispatchMessage(msg);
}

async function dispatchMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return;
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const method = msg.method;

  // Notifications carry no id and must not receive a JSON-RPC response.
  if (!hasId) {
    return;
  }

  try {
    if (method === "initialize") {
      const requestedVersion =
        msg.params && typeof msg.params.protocolVersion === "string" ? msg.params.protocolVersion : "2024-11-05";
      sendRpcMessage({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false }
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION
          }
        }
      });
      return;
    }

    if (method === "ping") {
      sendRpcMessage({ jsonrpc: "2.0", id: msg.id, result: {} });
      return;
    }

    if (method === "tools/list") {
      sendRpcMessage({
        jsonrpc: "2.0",
        id: msg.id,
        result: { tools: TOOLS }
      });
      return;
    }

    if (method === "tools/call") {
      const toolName = msg.params && typeof msg.params.name === "string" ? msg.params.name : "";
      const args = msg.params && typeof msg.params.arguments === "object" && msg.params.arguments ? msg.params.arguments : {};
      const result = await executeTool(toolName, args);
      sendRpcMessage({
        jsonrpc: "2.0",
        id: msg.id,
        result
      });
      return;
    }

    sendRpcMessage({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${String(method)}` }
    });
  } catch (error) {
    sendRpcMessage({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32603, message: error instanceof Error ? error.message : String(error) }
    });
  }
}

function sendRpcMessage(payload) {
  const json = JSON.stringify(payload);
  if (useContentLengthFraming) {
    const byteLength = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${byteLength}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function executeTool(toolName, args) {
  try {
    const bridge = await ensureBridgeReady();
    let response;

    if (toolName === "get_assistant_status") {
      response = await callBridge(bridge, "GET", "/api/status");
    } else if (toolName === "download_videos") {
      response = await callBridge(bridge, "POST", "/api/download", {
        text: typeof args.text === "string" ? args.text : "",
        subfolder: typeof args.subfolder === "string" ? args.subfolder : undefined,
        video: true,
        cover: args.cover === true,
        music: args.music === true
      });
    } else if (toolName === "extract_copywriting") {
      response = await callBridge(bridge, "POST", "/api/copywriting", {
        text: typeof args.text === "string" ? args.text : "",
        mode: args.mode === "cloud" ? "cloud" : "local",
        keepSourceVideo: args.keepSourceVideo === true,
        exportTimeline: args.exportTimeline === true
      });
    } else if (toolName === "transcribe_local_media") {
      response = await callBridge(bridge, "POST", "/api/transcribe", {
        paths: Array.isArray(args.paths) ? args.paths : [],
        mode: args.mode === "cloud" ? "cloud" : "local",
        exportTimeline: args.exportTimeline === true,
        outputFileName: typeof args.outputFileName === "string" ? args.outputFileName : undefined
      });
    } else if (toolName === "open_auth_window") {
      response = await callBridge(bridge, "POST", "/api/open-auth", {
        platform: args.platform === "weixin" ? "weixin" : args.platform === "douyin" ? "douyin" : ""
      });
    } else {
      return {
        isError: true,
        content: [{ type: "text", text: `未知工具：${toolName}` }]
      };
    }

    return {
      content: [{ type: "text", text: JSON.stringify(response, null, 2) }]
    };
  } catch (error) {
    return {
      isError: true,
      content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }]
    };
  }
}

function getBridgeInfoPath() {
  if (process.env.SVA_USER_DATA_DIR) {
    return path.join(process.env.SVA_USER_DATA_DIR, BRIDGE_INFO_FILE);
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, APP_DATA_FOLDER, BRIDGE_INFO_FILE);
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", APP_DATA_FOLDER, BRIDGE_INFO_FILE);
  }
  return path.join(os.homedir(), ".config", APP_DATA_FOLDER, BRIDGE_INFO_FILE);
}

function readBridgeInfo() {
  try {
    const filePath = getBridgeInfoPath();
    if (!fs.existsSync(filePath)) {
      return undefined;
    }
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

function resolveAppExecutable(recordedPath) {
  const candidates = [];
  if (process.env.SVA_EXECUTABLE_PATH) {
    candidates.push(process.env.SVA_EXECUTABLE_PATH);
  }
  if (recordedPath) {
    candidates.push(recordedPath);
  }

  if (process.platform === "win32") {
    // When running from <installDir>/resources/mcp/server.cjs
    candidates.push(path.resolve(__dirname, "..", "..", "短视频采集助手.exe"));
    // When running from <repo>/mcp/server.cjs
    candidates.push(path.resolve(__dirname, "..", "release", "win-unpacked", "短视频采集助手.exe"));
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidates.push(path.join(programFiles, "short-video-material-assistant", "短视频采集助手.exe"));
    candidates.push(path.join(localAppData, "Programs", "short-video-material-assistant", "短视频采集助手.exe"));
  } else if (process.platform === "darwin") {
    candidates.push(path.resolve(__dirname, "..", "..", "MacOS", "短视频采集助手"));
    candidates.push("/Applications/短视频采集助手.app/Contents/MacOS/短视频采集助手");
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function ensureBridgeReady() {
  const existing = readBridgeInfo();
  if (existing && existing.port && existing.token) {
    const healthy = await checkHealth(existing);
    if (healthy) {
      return existing;
    }
  }

  const exePath = resolveAppExecutable(existing && existing.executablePath);
  if (!exePath) {
    throw new Error(
      "未找到正在运行的短视频采集助手，也未找到可执行文件。请先打开一次「短视频采集助手」，或在 MCP 配置中设置环境变量 SVA_EXECUTABLE_PATH 指向短视频采集助手.exe。"
    );
  }

  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const child = spawn(exePath, ["--background"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: childEnv
  });
  child.unref();

  const deadline = Date.now() + STARTUP_WAIT_MS;
  while (Date.now() < deadline) {
    await delay(350);
    const info = readBridgeInfo();
    if (info && info.port && info.token) {
      const healthy = await checkHealth(info);
      if (healthy) {
        return info;
      }
    }
  }

  throw new Error("后台启动短视频采集助手超时，请手动打开一次软件后再重试。");
}

async function checkHealth(bridge) {
  try {
    const res = await httpRequest(bridge.port, bridge.token, "GET", "/health", undefined, HEALTH_TIMEOUT_MS);
    return res.statusCode === 200 && res.body && res.body.ok === true;
  } catch {
    return false;
  }
}

async function callBridge(bridge, method, apiPath, payload) {
  const res = await httpRequest(bridge.port, bridge.token, method, apiPath, payload, REQUEST_TIMEOUT_MS);
  if (res.statusCode >= 200 && res.statusCode < 300) {
    return res.body;
  }
  const message = (res.body && res.body.error) || `本机桥接服务返回错误（HTTP ${res.statusCode}）`;
  throw new Error(message);
}

function httpRequest(port, token, method, apiPath, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const bodyText = payload !== undefined ? JSON.stringify(payload) : undefined;
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json"
    };
    if (bodyText !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      headers["Content-Length"] = Buffer.byteLength(bodyText, "utf8");
    }

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: apiPath,
        method,
        headers,
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed;
          try {
            parsed = raw.trim() ? JSON.parse(raw) : {};
          } catch {
            parsed = { raw };
          }
          resolve({ statusCode: res.statusCode || 500, body: parsed });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("调用短视频采集助手超时"));
    });
    req.on("error", reject);
    if (bodyText !== undefined) {
      req.write(bodyText);
    }
    req.end();
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
