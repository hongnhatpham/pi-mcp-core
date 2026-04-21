import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { loadMetadataCache } from "./cache.js";
import { loadMcpConfig } from "./config.js";
import { createDirectToolExecutor, resolveDirectTools } from "./direct-tools.js";
import { flushMetadataCache, initializeCore } from "./init.js";
import type { McpRuntimeState } from "./state.js";
import { executeCall, executeConnect, executeDescribe, executeList, executeSearch, executeStatus } from "./proxy-tool.js";
import { getConfigPathFromArgv } from "./utils.js";

const MODES = ["status", "list", "search", "describe", "connect", "call"] as const;

type ProxyMode = typeof MODES[number];

export default function mcpCore(pi: ExtensionAPI) {
  let state: McpRuntimeState | null = null;
  let initPromise: Promise<McpRuntimeState> | null = null;
  let generation = 0;

  const earlyConfigPath = getConfigPathFromArgv();
  const earlyConfig = loadMcpConfig({ overridePath: earlyConfigPath });
  const earlyCache = loadMetadataCache();
  const prefix = earlyConfig.settings?.toolPrefix ?? "server";
  const directSpecs = resolveDirectTools(earlyConfig, earlyCache, prefix);
  const shouldRegisterProxy = earlyConfig.settings?.disableProxyTool !== true || directSpecs.length === 0;

  const ensureState = async (): Promise<McpRuntimeState | null> => {
    if (state) return state;
    if (!initPromise) return null;
    try {
      state = await initPromise;
      return state;
    } catch {
      return null;
    }
  };

  const shutdownState = async (current: McpRuntimeState | null) => {
    if (!current) return;
    try {
      flushMetadataCache(current);
    } finally {
      await current.lifecycle.gracefulShutdown();
    }
  };

  for (const spec of directSpecs) {
    pi.registerTool({
      name: spec.prefixedName,
      label: `MCP: ${spec.originalName}`,
      description: spec.description || "MCP direct tool",
      promptSnippet: spec.description || `Direct MCP tool from ${spec.serverName}`,
      parameters: Type.Unsafe<Record<string, unknown>>(spec.inputSchema ?? { type: "object", properties: {} }),
      execute: createDirectToolExecutor(() => state, () => initPromise, spec),
    });
  }

  pi.registerFlag("mcp-config", {
    description: "Path to MCP config file",
    type: "string",
  });

  pi.on("session_start", async (_event, ctx) => {
    const currentGeneration = ++generation;
    const previous = state;
    state = null;
    initPromise = null;
    await shutdownState(previous).catch((error) => {
      console.error("MCP shutdown failed", error);
    });
    if (currentGeneration !== generation) return;
    const nextPromise = initializeCore(pi, ctx);
    initPromise = nextPromise;
    try {
      const nextState = await nextPromise;
      if (currentGeneration !== generation || initPromise !== nextPromise) {
        await shutdownState(nextState);
        return;
      }
      state = nextState;
      initPromise = null;
    } catch (error) {
      console.error("MCP initialization failed", error);
      if (ctx.hasUI) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
      initPromise = null;
    }
  });

  pi.on("session_shutdown", async () => {
    ++generation;
    const current = state;
    state = null;
    initPromise = null;
    await shutdownState(current).catch((error) => {
      console.error("MCP shutdown failed", error);
    });
  });

  pi.registerCommand("mcp", {
    description: "Show MCP status, reconnect servers, or reload config",
    handler: async (args, ctx) => {
      const currentState = await ensureState();
      if (!currentState) {
        if (ctx.hasUI) ctx.ui.notify("MCP is not initialized", "error");
        return;
      }

      const [subcommand, target] = args.trim().split(/\s+/).filter(Boolean);
      if (!subcommand) {
        const result = executeStatus(currentState);
        if (ctx.hasUI) ctx.ui.notify(result.content.map((entry) => (entry.type === "text" ? entry.text : "")).join("\n"), "info");
        return;
      }

      if (subcommand === "reconnect") {
        if (target) {
          await currentState.manager.close(target);
          const result = await executeConnect(currentState, target);
          if (ctx.hasUI) ctx.ui.notify(result.content.map((entry) => (entry.type === "text" ? entry.text : "")).join("\n"), "info");
          return;
        }
        for (const serverName of Object.keys(currentState.config.mcpServers)) {
          await currentState.manager.close(serverName);
          const result = await executeConnect(currentState, serverName);
          if (ctx.hasUI) ctx.ui.notify(result.content.map((entry) => (entry.type === "text" ? entry.text : "")).join("\n"), "info");
        }
        return;
      }

      if (subcommand === "reload") {
        await shutdownState(currentState);
        state = null;
        initPromise = initializeCore(pi, ctx);
        const nextState = await ensureState();
        if (ctx.hasUI) ctx.ui.notify(nextState ? "MCP config reloaded" : "Failed to reload MCP config", nextState ? "info" : "error");
        return;
      }

      if (ctx.hasUI) ctx.ui.notify("Usage: /mcp [reconnect [server]|reload]", "info");
    },
  });

  if (shouldRegisterProxy) {
    pi.registerTool({
      name: "mcp",
      label: "MCP",
      description: "MCP gateway for status, search, describe, connect, and call",
      promptSnippet: "Use MCP servers through a single gateway tool",
      parameters: Type.Object({
        mode: Type.Optional(Type.Union(MODES.map((mode) => Type.Literal(mode)) as any)),
        server: Type.Optional(Type.String({ description: "MCP server name" })),
        tool: Type.Optional(Type.String({ description: "Formatted MCP tool name" })),
        query: Type.Optional(Type.String({ description: "Search query for MCP tools" })),
        arguments: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: "Arguments for an MCP tool call" })),
      }),
      execute: async (_toolCallId, params: { mode?: ProxyMode; server?: string; tool?: string; query?: string; arguments?: Record<string, unknown> }) => {
        const currentState = await ensureState();
        if (!currentState) {
          return {
            content: [{ type: "text", text: "MCP is not initialized" }],
            details: { error: "not_initialized" },
          };
        }

        const mode = params.mode ?? "status";
        switch (mode) {
          case "status":
            return executeStatus(currentState);
          case "list":
            if (!params.server) {
              return { content: [{ type: "text", text: "mode=list requires server" }], details: { error: "missing_server" } };
            }
            return executeList(currentState, params.server);
          case "search":
            if (!params.query) {
              return { content: [{ type: "text", text: "mode=search requires query" }], details: { error: "missing_query" } };
            }
            return executeSearch(currentState, params.query, params.server);
          case "describe":
            if (!params.tool) {
              return { content: [{ type: "text", text: "mode=describe requires tool" }], details: { error: "missing_tool" } };
            }
            return executeDescribe(currentState, params.tool, params.server);
          case "connect":
            if (!params.server) {
              return { content: [{ type: "text", text: "mode=connect requires server" }], details: { error: "missing_server" } };
            }
            return executeConnect(currentState, params.server);
          case "call":
            if (!params.tool) {
              return { content: [{ type: "text", text: "mode=call requires tool" }], details: { error: "missing_tool" } };
            }
            return executeCall(currentState, params.tool, params.arguments ?? {}, params.server);
          default:
            return { content: [{ type: "text", text: `Unsupported mode: ${String(mode)}` }], details: { error: "unsupported_mode" } };
        }
      },
    });
  }
}
