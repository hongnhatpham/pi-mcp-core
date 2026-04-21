import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { McpResource, McpTool, ServerEntry, ToolMetadata, ToolPrefix } from "./types.js";
import { formatResourceToolBaseName, formatToolName, isToolExcluded } from "./types.js";

const CACHE_VERSION = 1;
const CACHE_PATH = join(homedir(), ".pi", "agent", "mcp-cache.json");
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CachedTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface CachedResource {
  uri: string;
  name: string;
  description?: string;
}

export interface ServerCacheEntry {
  configHash: string;
  tools: CachedTool[];
  resources: CachedResource[];
  cachedAt: number;
}

export interface MetadataCache {
  version: number;
  servers: Record<string, ServerCacheEntry>;
}

export function getMetadataCachePath(): string {
  return CACHE_PATH;
}

export function loadMetadataCache(): MetadataCache | null {
  if (!existsSync(CACHE_PATH)) return null;

  try {
    const parsed = JSON.parse(readFileSync(CACHE_PATH, "utf8")) as MetadataCache;
    if (parsed.version !== CACHE_VERSION || !parsed.servers || typeof parsed.servers !== "object") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveMetadataCache(cache: MetadataCache): void {
  mkdirSync(dirname(CACHE_PATH), { recursive: true });

  const existing = loadMetadataCache();
  const merged: MetadataCache = {
    version: CACHE_VERSION,
    servers: {
      ...(existing?.servers ?? {}),
      ...cache.servers,
    },
  };

  const tempPath = `${CACHE_PATH}.${process.pid}.tmp`;
  writeFileSync(tempPath, JSON.stringify(merged, null, 2) + "\n", "utf8");
  renameSync(tempPath, CACHE_PATH);
}

const stableStringify = (value: unknown): string => {
  if (value === null || value === undefined || typeof value !== "object") {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? "undefined" : serialized;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(object[key])}`).join(",")}}`;
};

export function computeServerHash(definition: ServerEntry): string {
  const identity = {
    command: definition.command,
    args: definition.args,
    env: definition.env,
    cwd: definition.cwd,
    url: definition.url,
    headers: definition.headers,
    auth: definition.auth,
    bearerToken: definition.bearerToken,
    bearerTokenEnv: definition.bearerTokenEnv,
    exposeResources: definition.exposeResources,
    excludeTools: definition.excludeTools,
  };
  return createHash("sha256").update(stableStringify(identity)).digest("hex");
}

export function isServerCacheValid(entry: ServerCacheEntry, definition: ServerEntry, maxAgeMs = DEFAULT_MAX_AGE_MS): boolean {
  if (!entry || entry.configHash !== computeServerHash(definition)) return false;
  if (!entry.cachedAt || typeof entry.cachedAt !== "number") return false;
  if (maxAgeMs > 0 && Date.now() - entry.cachedAt > maxAgeMs) return false;
  return true;
}

export function serializeTools(tools: McpTool[]): CachedTool[] {
  return tools
    .filter((tool) => !!tool?.name)
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
}

export function serializeResources(resources: McpResource[]): CachedResource[] {
  return resources
    .filter((resource) => !!resource?.name && !!resource?.uri)
    .map((resource) => ({
      uri: resource.uri,
      name: resource.name,
      description: resource.description,
    }));
}

export function reconstructToolMetadata(
  serverName: string,
  entry: ServerCacheEntry,
  prefix: ToolPrefix,
  definition: Pick<ServerEntry, "excludeTools" | "exposeResources">,
): ToolMetadata[] {
  const output: ToolMetadata[] = [];

  for (const tool of entry.tools) {
    const formatted = formatToolName(tool.name, serverName, prefix);
    if (isToolExcluded(tool.name, formatted, definition.excludeTools)) continue;
    output.push({
      name: formatted,
      originalName: tool.name,
      serverName,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema,
    });
  }

  if (definition.exposeResources !== false) {
    for (const resource of entry.resources) {
      const baseName = formatResourceToolBaseName(resource.name);
      const formatted = formatToolName(baseName, serverName, prefix);
      if (isToolExcluded(baseName, formatted, definition.excludeTools)) continue;
      output.push({
        name: formatted,
        originalName: baseName,
        serverName,
        description: resource.description ?? `Read resource: ${resource.uri}`,
        resourceUri: resource.uri,
      });
    }
  }

  return output;
}
