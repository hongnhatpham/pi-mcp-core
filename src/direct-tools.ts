import type { ToolDefinition } from "@mariozechner/pi-coding-agent";
import type { MetadataCache } from "./cache.js";
import { isServerCacheValid } from "./cache.js";
import { lazyConnect, getFailureAgeSeconds } from "./init.js";
import { formatSchema } from "./metadata.js";
import type { McpRuntimeState } from "./state.js";
import type { ContentBlock, DirectToolSpec, McpConfig, McpContent, ToolPrefix } from "./types.js";
import { formatResourceToolBaseName, formatToolName, isBuiltinToolName, isToolExcluded } from "./types.js";

export function transformMcpContent(content: McpContent[]): ContentBlock[] {
  return content.map((entry) => {
    if (entry.type === "text") {
      return { type: "text", text: entry.text ?? "" };
    }
    if (entry.type === "image") {
      return { type: "image", data: entry.data ?? "", mimeType: entry.mimeType ?? "image/png" };
    }
    if (entry.type === "resource") {
      return { type: "text", text: `[Resource: ${entry.resource?.uri ?? "unknown"}]\n${entry.resource?.text ?? ""}` };
    }
    if (entry.type === "resource_link") {
      return { type: "text", text: `[Resource Link] ${entry.name ?? entry.uri ?? "unknown"}` };
    }
    return { type: "text", text: `[${entry.type}]` };
  });
}

const matchesDirectFilter = (filter: boolean | string[] | undefined, toolName: string): boolean => {
  if (filter === true) return true;
  if (!filter || filter.length === 0) return false;
  return filter.includes(toolName);
};

export function resolveDirectTools(config: McpConfig, cache: MetadataCache | null, prefix: ToolPrefix): DirectToolSpec[] {
  if (!cache) return [];
  const output: DirectToolSpec[] = [];
  const seen = new Set<string>();
  const globalFilter = config.settings?.directTools;

  for (const [serverName, definition] of Object.entries(config.mcpServers)) {
    const cached = cache.servers[serverName];
    if (!cached || !isServerCacheValid(cached, definition)) continue;

    const filter = definition.directTools ?? globalFilter;
    if (!filter) continue;

    for (const tool of cached.tools) {
      if (!matchesDirectFilter(filter, tool.name)) continue;
      const formatted = formatToolName(tool.name, serverName, prefix);
      if (isToolExcluded(tool.name, formatted, definition.excludeTools) || isBuiltinToolName(formatted) || seen.has(formatted)) {
        continue;
      }
      seen.add(formatted);
      output.push({
        prefixedName: formatted,
        originalName: tool.name,
        serverName,
        description: tool.description ?? "",
        inputSchema: tool.inputSchema,
      });
    }

    if (definition.exposeResources !== false) {
      for (const resource of cached.resources) {
        const baseName = formatResourceToolBaseName(resource.name);
        if (!matchesDirectFilter(filter, baseName)) continue;
        const formatted = formatToolName(baseName, serverName, prefix);
        if (isToolExcluded(baseName, formatted, definition.excludeTools) || isBuiltinToolName(formatted) || seen.has(formatted)) {
          continue;
        }
        seen.add(formatted);
        output.push({
          prefixedName: formatted,
          originalName: baseName,
          serverName,
          description: resource.description ?? `Read resource: ${resource.uri}`,
          resourceUri: resource.uri,
        });
      }
    }
  }

  return output;
}

export function createDirectToolExecutor(getState: () => McpRuntimeState | null, getInitPromise: () => Promise<McpRuntimeState> | null, spec: DirectToolSpec): ToolDefinition["execute"] {
  return async (_toolCallId, params) => {
    let state = getState();
    if (!state) {
      const pending = getInitPromise();
      if (pending) {
        state = await pending.catch(() => null);
      }
    }
    if (!state) {
      return {
        content: [{ type: "text", text: "MCP not initialized" }],
        details: { error: "not_initialized" },
      };
    }

    const connection = await lazyConnect(state, spec.serverName);
    if (!connection) {
      const failedAgo = getFailureAgeSeconds(state, spec.serverName);
      return {
        content: [{ type: "text", text: `MCP server ${spec.serverName} not available${failedAgo !== null ? ` (failed ${failedAgo}s ago)` : ""}` }],
        details: { error: "server_unavailable", server: spec.serverName },
      };
    }

    if (connection.status === "unsupported-auth") {
      return {
        content: [{ type: "text", text: connection.error ?? `MCP server ${spec.serverName} uses unsupported auth` }],
        details: { error: "unsupported_auth", server: spec.serverName },
      };
    }

    try {
      if (spec.resourceUri) {
        const result = await state.manager.readResource(spec.serverName, spec.resourceUri);
        const content = (result.contents ?? []).map((entry) => ({
          type: "text" as const,
          text: "text" in entry ? entry.text : JSON.stringify(entry),
        }));
        return {
          content: content.length > 0 ? content : [{ type: "text", text: "(empty resource)" }],
          details: { server: spec.serverName, resourceUri: spec.resourceUri },
        };
      }

      const result = await state.manager.callTool(spec.serverName, spec.originalName, (params ?? {}) as Record<string, unknown>);
      const content = transformMcpContent((result.content ?? []) as McpContent[]);
      if (result.isError) {
        const text = content.filter((entry): entry is { type: "text"; text: string } => entry.type === "text").map((entry) => entry.text).join("\n") || "Tool execution failed";
        return {
          content: [{ type: "text", text: `${text}\n\nExpected parameters:\n${formatSchema(spec.inputSchema)}` }],
          details: { error: "tool_error", server: spec.serverName, tool: spec.originalName },
        };
      }
      return {
        content: content.length > 0 ? content : [{ type: "text", text: "(empty result)" }],
        details: { server: spec.serverName, tool: spec.originalName },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        content: [{ type: "text", text: `${message}\n\nExpected parameters:\n${formatSchema(spec.inputSchema)}` }],
        details: { error: "call_failed", server: spec.serverName, tool: spec.originalName },
      };
    }
  };
}
