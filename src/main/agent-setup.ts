import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import type {
  AgentIntegrationApplyResult,
  AgentIntegrationInfo,
  AgentRuntimeMode,
  AgentTarget,
  AgentTargetInfo
} from "../shared/types.js";

const CODEX_SERVER_KEY = "short_video_assistant";
const ANTIGRAVITY_SERVER_KEY = "short-video-assistant";
const SKILL_FOLDER_NAME = "short-video-material-assistant";

interface RuntimeConfig {
  mode: AgentRuntimeMode;
  command: string;
  mcpServerPath: string;
  executablePath?: string;
  env: Record<string, string>;
}

export function getAgentIntegrationInfo(customPaths?: Partial<Record<AgentTarget, string>>): AgentIntegrationInfo {
  const runtime = resolveRuntimeConfig();
  return {
    runtimeMode: runtime.mode,
    runtimeCommand: runtime.command,
    mcpServerPath: runtime.mcpServerPath,
    executablePath: runtime.executablePath,
    targets: {
      codex: buildTargetInfo("codex", runtime, customPaths?.codex),
      antigravity: buildTargetInfo("antigravity", runtime, customPaths?.antigravity)
    }
  };
}

export async function pickAgentConfigPath(
  window: BrowserWindow,
  target: AgentTarget,
  currentPath?: string
): Promise<string | undefined> {
  const defaultPath = (currentPath || "").trim() || getDefaultConfigPath(target);
  const isToml = target === "codex";
  const result = await dialog.showSaveDialog(window, {
    title: isToml ? "选择 Codex 配置文件（config.toml）" : "选择 Antigravity 配置文件（mcp_config.json）",
    buttonLabel: "选择此路径",
    defaultPath,
    filters: isToml
      ? [{ name: "TOML 配置文件", extensions: ["toml"] }]
      : [{ name: "JSON 配置文件", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) {
    return undefined;
  }
  return result.filePath;
}

export function applyAgentIntegration(
  target: AgentTarget,
  customConfigPath?: string,
  installSkill = true
): AgentIntegrationApplyResult {
  const runtime = resolveRuntimeConfig();
  if (!fs.existsSync(runtime.mcpServerPath)) {
    throw new Error(`未找到内置 MCP 脚本：${runtime.mcpServerPath}`);
  }

  const configPath = normalizeConfigPath(target, customConfigPath);
  const configDir = path.dirname(configPath);
  fs.mkdirSync(configDir, { recursive: true });

  let backupPath: string | undefined;
  let existingContent = "";
  if (fs.existsSync(configPath)) {
    existingContent = fs.readFileSync(configPath, "utf8");
    if (existingContent.trim().length > 0) {
      backupPath = `${configPath}.bak`;
      fs.writeFileSync(backupPath, existingContent, "utf8");
    }
  }

  if (target === "codex") {
    const snippet = buildCodexTomlSnippet(runtime);
    const updated = upsertCodexToml(existingContent, snippet);
    fs.writeFileSync(configPath, updated, "utf8");
  } else {
    const serverEntry = buildAntigravityServerEntry(runtime);
    const updated = upsertAntigravityJson(existingContent, serverEntry);
    fs.writeFileSync(configPath, updated, "utf8");
  }

  let skillInstalled = false;
  const skillPath = getDefaultSkillPath(target);
  if (installSkill) {
    fs.mkdirSync(path.dirname(skillPath), { recursive: true });
    fs.writeFileSync(skillPath, buildSkillContent(target), "utf8");
    skillInstalled = true;
  }

  const label = target === "codex" ? "Codex" : "Antigravity";
  return {
    ok: true,
    target,
    configPath,
    backupPath,
    skillPath: skillInstalled ? skillPath : undefined,
    skillInstalled,
    message: `已无损写入 ${label} 配置${skillInstalled ? "并安装使用说明（Skill）" : ""}，重启 ${label} 后即可直接发链接调用。`
  };
}

export function upsertCodexToml(existingText: string, snippet: string): string {
  const eol = existingText.includes("\r\n") ? "\r\n" : "\n";
  const lines = existingText ? existingText.split(/\r?\n/) : [];
  const kept: string[] = [];
  let skippingManagedTable = false;

  for (const line of lines) {
    const headerMatch = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    if (headerMatch) {
      const tableName = headerMatch[1].trim();
      skippingManagedTable = isManagedCodexTable(tableName);
      if (skippingManagedTable) {
        continue;
      }
    }
    if (!skippingManagedTable) {
      kept.push(line);
    }
  }

  while (kept.length > 0 && kept[kept.length - 1].trim() === "") {
    kept.pop();
  }

  const normalizedSnippet = snippet.trim().replace(/\r?\n/g, eol);
  if (kept.length === 0) {
    return `${normalizedSnippet}${eol}`;
  }
  return `${kept.join(eol)}${eol}${eol}${normalizedSnippet}${eol}`;
}

export function upsertAntigravityJson(
  existingText: string,
  serverEntry: { command: string; args: string[]; env?: Record<string, string> }
): string {
  let root: Record<string, unknown> = {};
  if (existingText.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingText);
    } catch {
      throw new Error("现有 mcp_config.json 格式有误，为避免破坏原配置已中止写入；请先修复 JSON 语法或改用「复制配置」手动粘贴。");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("现有 mcp_config.json 根节点不是 JSON 对象，已中止写入。");
    }
    root = parsed as Record<string, unknown>;
  }

  const existingServers =
    root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)
      ? ({ ...(root.mcpServers as Record<string, unknown>) })
      : {};
  existingServers[ANTIGRAVITY_SERVER_KEY] = serverEntry;

  return `${JSON.stringify({ ...root, mcpServers: existingServers }, null, 2)}\n`;
}

export function isCodexConfigPresent(content: string): boolean {
  return content.split(/\r?\n/).some((line) => {
    const match = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
    return Boolean(match && isManagedCodexTable(match[1].trim()));
  });
}

export function isAntigravityConfigPresent(content: string): boolean {
  if (!content.trim()) {
    return false;
  }
  try {
    const parsed = JSON.parse(content) as { mcpServers?: Record<string, unknown> };
    return Boolean(parsed?.mcpServers && typeof parsed.mcpServers === "object" && ANTIGRAVITY_SERVER_KEY in parsed.mcpServers);
  } catch {
    return false;
  }
}

function buildTargetInfo(target: AgentTarget, runtime: RuntimeConfig, customConfigPath?: string): AgentTargetInfo {
  const configPath = normalizeConfigPath(target, customConfigPath);
  const configExists = fs.existsSync(configPath);
  let configured = false;
  if (configExists) {
    try {
      const content = fs.readFileSync(configPath, "utf8");
      configured = target === "codex" ? isCodexConfigPresent(content) : isAntigravityConfigPresent(content);
    } catch {
      configured = false;
    }
  }

  const skillPath = getDefaultSkillPath(target);
  const snippet =
    target === "codex"
      ? buildCodexTomlSnippet(runtime)
      : JSON.stringify({ mcpServers: { [ANTIGRAVITY_SERVER_KEY]: buildAntigravityServerEntry(runtime) } }, null, 2);

  return {
    target,
    label: target === "codex" ? "Codex" : "Antigravity",
    configPath,
    configExists,
    configured,
    skillPath,
    skillInstalled: fs.existsSync(skillPath),
    snippet
  };
}

function resolveRuntimeConfig(): RuntimeConfig {
  const mcpServerPath = app.isPackaged
    ? path.join(process.resourcesPath, "mcp", "server.cjs")
    : path.join(app.getAppPath(), "mcp", "server.cjs");
  const executablePath = resolveCurrentExecutablePath();
  const nodeExecutable = detectNodeExecutable();

  if (nodeExecutable) {
    const env: Record<string, string> = {};
    if (executablePath) {
      env.SVA_EXECUTABLE_PATH = executablePath;
    }
    return {
      mode: "node",
      command: nodeExecutable,
      mcpServerPath,
      executablePath,
      env
    };
  }

  if (executablePath) {
    return {
      mode: "bundled-electron",
      command: executablePath,
      mcpServerPath,
      executablePath,
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        SVA_EXECUTABLE_PATH: executablePath
      }
    };
  }

  return {
    mode: "node",
    command: "node",
    mcpServerPath,
    executablePath,
    env: {}
  };
}

function resolveCurrentExecutablePath(): string | undefined {
  if (app.isPackaged && fs.existsSync(process.execPath)) {
    return process.execPath;
  }
  const unpackedExe =
    process.platform === "win32"
      ? path.join(app.getAppPath(), "release", "win-unpacked", "短视频采集助手.exe")
      : undefined;
  if (unpackedExe && fs.existsSync(unpackedExe)) {
    return unpackedExe;
  }
  return undefined;
}

function detectNodeExecutable(): string | undefined {
  try {
    const locator = process.platform === "win32" ? "where.exe" : "which";
    const output = execFileSync(locator, ["node"], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const candidates = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && fs.existsSync(line));
    const preferred =
      process.platform === "win32"
        ? candidates.find((item) => item.toLowerCase().endsWith(".exe")) || candidates[0]
        : candidates[0];
    if (preferred) {
      return preferred;
    }
  } catch {
    // Fall back to common installation paths.
  }

  const fallbacks =
    process.platform === "win32"
      ? [
          path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"),
          path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "nodejs", "node.exe"),
          path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Programs", "nodejs", "node.exe")
        ]
      : ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"];

  return fallbacks.find((candidate) => fs.existsSync(candidate));
}

function getDefaultConfigPath(target: AgentTarget): string {
  if (target === "codex") {
    const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
    return path.join(codexHome, "config.toml");
  }
  return path.join(os.homedir(), ".gemini", "config", "mcp_config.json");
}

function getDefaultSkillPath(target: AgentTarget): string {
  if (target === "codex") {
    return path.join(os.homedir(), ".agents", "skills", SKILL_FOLDER_NAME, "SKILL.md");
  }
  return path.join(os.homedir(), ".gemini", "config", "skills", SKILL_FOLDER_NAME, "SKILL.md");
}

function normalizeConfigPath(target: AgentTarget, customPath?: string): string {
  const candidate = (customPath || "").trim();
  if (!candidate) {
    return getDefaultConfigPath(target);
  }
  if (!path.isAbsolute(candidate)) {
    throw new Error("请使用配置文件的绝对路径");
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    return path.join(candidate, target === "codex" ? "config.toml" : "mcp_config.json");
  }
  return candidate;
}

function buildCodexTomlSnippet(runtime: RuntimeConfig): string {
  const lines = [
    `[mcp_servers.${CODEX_SERVER_KEY}]`,
    `command = ${tomlString(toForwardSlashes(runtime.command))}`,
    `args = [${tomlString(toForwardSlashes(runtime.mcpServerPath))}]`
  ];
  const envEntries = Object.entries(runtime.env);
  if (envEntries.length > 0) {
    lines.push("", `[mcp_servers.${CODEX_SERVER_KEY}.env]`);
    for (const [key, value] of envEntries) {
      const formatted = key.endsWith("_PATH") ? toForwardSlashes(value) : value;
      lines.push(`${key} = ${tomlString(formatted)}`);
    }
  }
  return lines.join("\n");
}

function buildAntigravityServerEntry(runtime: RuntimeConfig): {
  command: string;
  args: string[];
  env?: Record<string, string>;
} {
  const entry: { command: string; args: string[]; env?: Record<string, string> } = {
    command: runtime.command,
    args: [runtime.mcpServerPath]
  };
  if (Object.keys(runtime.env).length > 0) {
    entry.env = { ...runtime.env };
  }
  return entry;
}

function buildSkillContent(target: AgentTarget): string {
  if (target === "codex") {
    const sourcePath = app.isPackaged
      ? path.join(process.resourcesPath, "mcp", "skill", "SKILL.md")
      : path.join(app.getAppPath(), "docs", "codex-skill", "SKILL.md");
    if (fs.existsSync(sourcePath)) {
      return fs.readFileSync(sourcePath, "utf8");
    }
  }

  const serverLabel = target === "codex" ? CODEX_SERVER_KEY : ANTIGRAVITY_SERVER_KEY;
  return [
    "---",
    `name: ${SKILL_FOLDER_NAME}`,
    "description: >-",
    `  Use the \`${serverLabel}\` MCP server to download Douyin, TikTok, Xiaohongshu,`,
    "  or WeChat Channels videos, extract Simplified Chinese copywriting/transcripts (with",
    "  optional timestamps), or batch-transcribe local video files/folders. Activate whenever",
    "  the user pastes short-video share links and asks to download videos, extract/rewrite",
    "  spoken scripts, or transcribe local videos.",
    "---",
    "",
    `# 短视频采集助手（${target === "codex" ? "Codex" : "Antigravity"} Skill）`,
    "",
    `使用已接入的 \`${serverLabel}\` MCP 服务器直接调用本机「短视频采集助手」，自动复用软件内已登录的抖音 / 微信视频号（腾讯元宝）会话与系统安全加密的豆包 API Key。`,
    "",
    "## 工具调用规范",
    "",
    "1. **检查状态 (`get_assistant_status`)**：首次调用或不确定授权/云端 Key 状态时先调用，严禁索要或打印 Cookie / API Key 原文。",
    "2. **批量下载视频 (`download_videos`)**：支持一次传入多条分享文案或链接，完成后返回本地保存路径与成功/失败详情。",
    "3. **提取文案 (`extract_copywriting`)**：默认传 `mode: \"local\"`（免费离线 SenseVoiceSmall）；仅当用户明确要求云端豆包或时间轴时才传 `mode: \"cloud\"` 与 `exportTimeline: true`；默认 `keepSourceVideo: false`。",
    "4. **本地视频/文件夹转文字 (`transcribe_local_media`)**：批量转写本机视频路径，绝不删除用户原有视频。",
    "5. **授权引导 (`open_auth_window`)**：若提示抖音或视频号未登录/过期，调用本工具弹出授权窗口供用户本人扫码后重试。",
    ""
  ].join("\n");
}

function isManagedCodexTable(tableName: string): boolean {
  const normalized = tableName.replace(/["'\s]/g, "");
  return (
    normalized === `mcp_servers.${CODEX_SERVER_KEY}` ||
    normalized.startsWith(`mcp_servers.${CODEX_SERVER_KEY}.`)
  );
}

function toForwardSlashes(value: string): string {
  return process.platform === "win32" ? value.replace(/\\/g, "/") : value;
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}
