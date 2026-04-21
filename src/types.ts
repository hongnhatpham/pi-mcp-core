import type { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";

export type ToolPrefix = "server" | "short" | "none";
export type LifecycleMode = "lazy" | "eager" | "keep-alive";
export type Transport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport;
export type DirectToolsSetting = boolean | string[];

export interface McpSettings {
  toolPrefix?: ToolPrefix;
  idleTimeout?: number;
  disableProxyTool?: boolean;
  directTools?: DirectToolsSetting;
}

export interface ServerEntry {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  auth?: "bearer" | "oauth" | false;
  bearerToken?: string;
  bearerTokenEnv?: string;
  oauth?: Record<string, unknown> | false;
  lifecycle?: LifecycleMode;
  idleTimeout?: number;
  exposeResources?: boolean;
  directTools?: DirectToolsSetting;
  excludeTools?: string[];
  debug?: boolean;
}

export interface McpConfig {
  settings?: McpSettings;
  mcpServers: Record<string, ServerEntry>;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpResource {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface ToolMetadata {
  name: string;
  originalName: string;
  serverName: string;
  description: string;
  inputSchema?: unknown;
  resourceUri?: string;
}

export interface DirectToolSpec {
  prefixedName: string;
  originalName: string;
  serverName: string;
  description: string;
  inputSchema?: unknown;
  resourceUri?: string;
}

export interface ContentBlockText {
  type: "text";
  text: string;
}

export interface ContentBlockImage {
  type: "image";
  data: string;
  mimeType: string;
}

export type ContentBlock = ContentBlockText | ContentBlockImage;

export interface McpContent {
  type: "text" | "image" | "audio" | "resource" | "resource_link";
  text?: string;
  data?: string;
  mimeType?: string;
  resource?: {
    uri: string;
    text?: string;
    blob?: string;
  };
  uri?: string;
  name?: string;
}

const BUILTIN_NAMES = new Set(["read", "bash", "edit", "write", "grep", "find", "ls", "mcp"]);

const sanitizePart = (value: string) =>
  value
    .replace(/^@[^/]+\//, "")
    .replace(/-mcp$/i, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();

export function getServerPrefix(serverName: string, prefix: ToolPrefix): string {
  if (prefix === "none") return "";
  const base = prefix === "short" ? sanitizePart(serverName) : sanitizePart(serverName);
  return base;
}

export function formatToolName(originalName: string, serverName: string, prefix: ToolPrefix): string {
  if (prefix === "none") return sanitizePart(originalName);
  const serverPart = getServerPrefix(serverName, prefix);
  const toolPart = sanitizePart(originalName);
  return [serverPart, toolPart].filter(Boolean).join("_");
}

export function formatResourceToolBaseName(resourceName: string): string {
  return `get_${sanitizePart(resourceName)}`;
}

export function isToolExcluded(originalName: string, formattedName: string, excludeTools?: string[]): boolean {
  if (!excludeTools || excludeTools.length === 0) return false;
  return excludeTools.includes(originalName) || excludeTools.includes(formattedName);
}

export function isBuiltinToolName(name: string): boolean {
  return BUILTIN_NAMES.has(name);
}
