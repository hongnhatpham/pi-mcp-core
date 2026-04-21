import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import type { McpRuntimeState } from "./state.js";
import { loadMcpConfig } from "./config.js";
import { computeServerHash, isServerCacheValid, loadMetadataCache, reconstructToolMetadata, saveMetadataCache, serializeResources, serializeTools } from "./cache.js";
import { McpLifecycleManager } from "./lifecycle.js";
import { buildToolMetadata } from "./metadata.js";
import { McpServerManager } from "./server-manager.js";
import type { ServerConnection } from "./server-manager.js";

const FAILURE_BACKOFF_MS = 60_000;

export async function initializeCore(pi: ExtensionAPI, _ctx: ExtensionContext): Promise<McpRuntimeState> {
  const config = loadMcpConfig({ overridePath: pi.getFlag("mcp-config") as string | undefined });
  const manager = new McpServerManager();
  const lifecycle = new McpLifecycleManager(manager);
  const toolMetadata = new Map<string, ReturnType<typeof buildToolMetadata>>();
  const failureTracker = new Map<string, number>();
  const state: McpRuntimeState = {
    config,
    manager,
    lifecycle,
    toolMetadata,
    failureTracker,
  };

  const prefix = config.settings?.toolPrefix ?? "server";
  const cache = loadMetadataCache();

  if (!cache && !config.settings?.disableProxyTool) {
    saveMetadataCache({ version: 1, servers: {} });
  }

  for (const [serverName, definition] of Object.entries(config.mcpServers)) {
    lifecycle.registerServer(serverName, definition);
    const cached = cache?.servers?.[serverName];
    if (cached && isServerCacheValid(cached, definition)) {
      toolMetadata.set(serverName, reconstructToolMetadata(serverName, cached, prefix, definition));
    }
  }

  const startupServers = Object.entries(config.mcpServers).filter(([, definition]) => {
    const mode = definition.lifecycle ?? "lazy";
    return mode === "eager" || mode === "keep-alive";
  });

  if (startupServers.length > 0) {
    await Promise.all(startupServers.map(async ([serverName, definition]) => {
      try {
        const connection = await manager.connect(serverName, definition);
        await refreshMetadataForConnection(state, serverName, connection);
      } catch (error) {
        failureTracker.set(serverName, Date.now());
        console.warn(`MCP: failed to connect to ${serverName}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }));
  }

  lifecycle.setReconnectCallback((serverName) => {
    const connection = manager.getConnection(serverName);
    if (connection) {
      void refreshMetadataForConnection(state, serverName, connection);
    }
    failureTracker.delete(serverName);
  });

  lifecycle.setIdleShutdownCallback((serverName) => {
    failureTracker.delete(serverName);
  });

  lifecycle.setGlobalIdleTimeout(config.settings?.idleTimeout ?? 10);
  lifecycle.startHealthChecks();

  return state;
}

export async function refreshMetadataForConnection(state: McpRuntimeState, serverName: string, connection: ServerConnection): Promise<void> {
  if (connection.status !== "connected") return;
  const definition = state.config.mcpServers[serverName];
  if (!definition) return;
  const prefix = state.config.settings?.toolPrefix ?? "server";
  state.toolMetadata.set(serverName, buildToolMetadata(serverName, connection.tools, connection.resources, prefix, definition));

  const entry = {
    configHash: computeServerHash(definition),
    tools: serializeTools(connection.tools),
    resources: definition.exposeResources === false ? [] : serializeResources(connection.resources),
    cachedAt: Date.now(),
  };
  saveMetadataCache({ version: 1, servers: { [serverName]: entry } });
}

export async function lazyConnect(state: McpRuntimeState, serverName: string): Promise<ServerConnection | null> {
  const existing = state.manager.getConnection(serverName);
  if (existing?.status === "connected") {
    return existing;
  }
  if (existing?.status === "unsupported-auth") {
    return existing;
  }

  const failedAt = state.failureTracker.get(serverName);
  if (failedAt && Date.now() - failedAt < FAILURE_BACKOFF_MS) {
    return null;
  }

  const definition = state.config.mcpServers[serverName];
  if (!definition) return null;

  try {
    const connection = await state.manager.connect(serverName, definition);
    if (connection.status === "connected") {
      await refreshMetadataForConnection(state, serverName, connection);
      state.failureTracker.delete(serverName);
    }
    return connection;
  } catch {
    state.failureTracker.set(serverName, Date.now());
    return null;
  }
}

export function getFailureAgeSeconds(state: McpRuntimeState, serverName: string): number | null {
  const failedAt = state.failureTracker.get(serverName);
  if (!failedAt) return null;
  const ageMs = Date.now() - failedAt;
  if (ageMs > FAILURE_BACKOFF_MS) return null;
  return Math.round(ageMs / 1000);
}

export function flushMetadataCache(_state: McpRuntimeState): void {
  // metadata is persisted when connections are refreshed; nothing extra required here
}
