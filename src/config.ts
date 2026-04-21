import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import type { DirectToolsSetting, LifecycleMode, McpConfig, McpSettings, ServerEntry, ToolPrefix } from "./types.js";

const USER_CONFIG_PATH = join(homedir(), ".pi", "agent", "mcp.json");
const PROJECT_CONFIG_PATH = ".pi/mcp.json";

export interface LoadConfigOptions {
  overridePath?: string;
  cwd?: string;
}

const readJsonFile = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

const asObject = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
};

const asOptionalString = (value: unknown, label: string): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  return value;
};

const asOptionalBoolean = (value: unknown, label: string): boolean | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`${label} must be a boolean`);
  return value;
};

const asOptionalNumber = (value: unknown, label: string): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} must be a finite number`);
  return value;
};

const asOptionalStringArray = (value: unknown, label: string): string[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new Error(`${label} must be an array of strings`);
  }
  return [...value];
};

const asOptionalRecord = (value: unknown, label: string): Record<string, string> | undefined => {
  if (value === undefined) return undefined;
  const object = asObject(value, label);
  const output: Record<string, string> = {};
  for (const [key, entry] of Object.entries(object)) {
    if (typeof entry !== "string") throw new Error(`${label}.${key} must be a string`);
    output[key] = entry;
  }
  return output;
};

const asOptionalPrefix = (value: unknown, label: string): ToolPrefix | undefined => {
  if (value === undefined) return undefined;
  if (value !== "server" && value !== "short" && value !== "none") {
    throw new Error(`${label} must be one of: server, short, none`);
  }
  return value;
};

const asOptionalLifecycle = (value: unknown, label: string): LifecycleMode | undefined => {
  if (value === undefined) return undefined;
  if (value !== "lazy" && value !== "eager" && value !== "keep-alive") {
    throw new Error(`${label} must be one of: lazy, eager, keep-alive`);
  }
  return value;
};

const asOptionalDirectTools = (value: unknown, label: string): DirectToolsSetting | undefined => {
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
    return [...value];
  }
  throw new Error(`${label} must be a boolean or string[]`);
};

const validateSettings = (value: unknown): McpSettings | undefined => {
  if (value === undefined) return undefined;
  const object = asObject(value, "settings");
  return {
    toolPrefix: asOptionalPrefix(object.toolPrefix, "settings.toolPrefix"),
    idleTimeout: asOptionalNumber(object.idleTimeout, "settings.idleTimeout"),
    disableProxyTool: asOptionalBoolean(object.disableProxyTool, "settings.disableProxyTool"),
    directTools: asOptionalDirectTools(object.directTools, "settings.directTools"),
  };
};

const validateServer = (name: string, value: unknown): ServerEntry => {
  const object = asObject(value, `mcpServers.${name}`);
  return {
    command: asOptionalString(object.command, `mcpServers.${name}.command`),
    args: asOptionalStringArray(object.args, `mcpServers.${name}.args`),
    env: asOptionalRecord(object.env, `mcpServers.${name}.env`),
    cwd: asOptionalString(object.cwd, `mcpServers.${name}.cwd`),
    url: asOptionalString(object.url, `mcpServers.${name}.url`),
    headers: asOptionalRecord(object.headers, `mcpServers.${name}.headers`),
    auth: object.auth === undefined
      ? undefined
      : object.auth === false || object.auth === "bearer" || object.auth === "oauth"
        ? object.auth
        : (() => {
            throw new Error(`mcpServers.${name}.auth must be false, bearer, or oauth`);
          })(),
    bearerToken: asOptionalString(object.bearerToken, `mcpServers.${name}.bearerToken`),
    bearerTokenEnv: asOptionalString(object.bearerTokenEnv, `mcpServers.${name}.bearerTokenEnv`),
    oauth: object.oauth === undefined
      ? undefined
      : object.oauth === false
        ? false
        : asObject(object.oauth, `mcpServers.${name}.oauth`),
    lifecycle: asOptionalLifecycle(object.lifecycle, `mcpServers.${name}.lifecycle`),
    idleTimeout: asOptionalNumber(object.idleTimeout, `mcpServers.${name}.idleTimeout`),
    exposeResources: asOptionalBoolean(object.exposeResources, `mcpServers.${name}.exposeResources`),
    directTools: asOptionalDirectTools(object.directTools, `mcpServers.${name}.directTools`),
    excludeTools: asOptionalStringArray(object.excludeTools, `mcpServers.${name}.excludeTools`),
    debug: asOptionalBoolean(object.debug, `mcpServers.${name}.debug`),
  };
};

export function validateConfig(raw: unknown): McpConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("MCP config root must be an object");
  }

  const object = raw as Record<string, unknown>;
  const serverObject = object.mcpServers ?? {};
  const mcpServersObject = asObject(serverObject, "mcpServers");
  const mcpServers: Record<string, ServerEntry> = {};

  for (const [name, server] of Object.entries(mcpServersObject)) {
    mcpServers[name] = validateServer(name, server);
  }

  return {
    settings: validateSettings(object.settings),
    mcpServers,
  };
}

const mergeSettings = (base?: McpSettings, override?: McpSettings): McpSettings | undefined => {
  if (!base && !override) return undefined;
  return { ...(base ?? {}), ...(override ?? {}) };
};

const mergeConfigs = (base: McpConfig, override: McpConfig): McpConfig => ({
  settings: mergeSettings(base.settings, override.settings),
  mcpServers: {
    ...base.mcpServers,
    ...override.mcpServers,
  },
});

export function getUserConfigPath(overridePath?: string): string {
  return overridePath ? resolve(overridePath) : USER_CONFIG_PATH;
}

export function getProjectConfigPath(cwd: string): string {
  return resolve(cwd, PROJECT_CONFIG_PATH);
}

export function loadMcpConfig(options: LoadConfigOptions = {}): McpConfig {
  const cwd = options.cwd ?? process.cwd();
  const userPath = getUserConfigPath(options.overridePath);
  const projectPath = getProjectConfigPath(cwd);

  let config: McpConfig = { mcpServers: {} };

  if (existsSync(userPath)) {
    config = mergeConfigs(config, validateConfig(readJsonFile(userPath)));
  }

  if (existsSync(projectPath) && projectPath !== userPath) {
    config = mergeConfigs(config, validateConfig(readJsonFile(projectPath)));
  }

  return config;
}
