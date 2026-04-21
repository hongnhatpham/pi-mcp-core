import type { AgentToolResult } from "@mariozechner/pi-coding-agent";
import { findToolMatches, formatSchema } from "./metadata.js";
import type { McpRuntimeState } from "./state.js";
import type { ContentBlock, McpContent, ToolMetadata } from "./types.js";
import { transformMcpContent } from "./direct-tools.js";
import { getFailureAgeSeconds, lazyConnect } from "./init.js";

export type ProxyResult = AgentToolResult<Record<string, unknown>>;

const countTools = (state: McpRuntimeState): number => [...state.toolMetadata.values()].reduce((total, entry) => total + entry.length, 0);

const textResult = (text: string, details: Record<string, unknown> = {}): ProxyResult => ({
  content: [{ type: "text", text }],
  details,
});

export function executeStatus(state: McpRuntimeState): ProxyResult {
  const lines = [`MCP: ${countTools(state)} cached tool(s) across ${Object.keys(state.config.mcpServers).length} server(s)`, ""];

  for (const serverName of Object.keys(state.config.mcpServers)) {
    const connection = state.manager.getConnection(serverName);
    const cachedCount = state.toolMetadata.get(serverName)?.length ?? 0;
    if (connection?.status === "connected") {
      lines.push(`✓ ${serverName} (${cachedCount} tools)`);
      continue;
    }
    if (connection?.status === "unsupported-auth") {
      lines.push(`⚠ ${serverName} (${connection.error ?? "unsupported auth"})`);
      continue;
    }
    const failedAgo = getFailureAgeSeconds(state, serverName);
    if (failedAgo !== null) {
      lines.push(`✗ ${serverName} (failed ${failedAgo}s ago)`);
      continue;
    }
    lines.push(`○ ${serverName} (${cachedCount} tools cached)`);
  }

  return textResult(lines.join("\n"), { mode: "status" });
}

export function executeList(state: McpRuntimeState, serverName: string): ProxyResult {
  const metadata = state.toolMetadata.get(serverName) ?? [];
  if (!state.config.mcpServers[serverName]) {
    return textResult(`Unknown MCP server: ${serverName}`, { mode: "list", error: "unknown_server" });
  }
  if (metadata.length === 0) {
    return textResult(`No cached tools for ${serverName}. Try mcp({ mode: "connect", server: "${serverName}" }).`, { mode: "list", server: serverName });
  }

  const lines = [`${serverName} tools:`, "", ...metadata.map((tool) => `${tool.name}${tool.description ? ` — ${tool.description}` : ""}`)];
  return textResult(lines.join("\n"), { mode: "list", server: serverName, count: metadata.length });
}

export function executeSearch(state: McpRuntimeState, query: string, serverName?: string): ProxyResult {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return textResult("Search query cannot be empty", { mode: "search", error: "empty_query" });
  }

  const matches: ToolMetadata[] = [];
  for (const [bucketServer, metadata] of state.toolMetadata.entries()) {
    if (serverName && bucketServer !== serverName) continue;
    for (const tool of metadata) {
      const haystack = `${tool.name} ${tool.description}`.toLowerCase();
      if (terms.some((term) => haystack.includes(term))) {
        matches.push(tool);
      }
    }
  }

  if (matches.length === 0) {
    return textResult(`No MCP tools match "${query}"`, { mode: "search", count: 0 });
  }

  const lines = [`Found ${matches.length} tool(s):`, ""];
  for (const match of matches) {
    lines.push(`${match.name}`);
    lines.push(`  server: ${match.serverName}`);
    if (match.description) lines.push(`  ${match.description}`);
    if (match.inputSchema) lines.push(`  ${formatSchema(match.inputSchema, "  ")}`);
    lines.push("");
  }
  return textResult(lines.join("\n").trim(), { mode: "search", count: matches.length });
}

export function executeDescribe(state: McpRuntimeState, toolName: string, serverName?: string): ProxyResult {
  const matches = findToolMatches(state.toolMetadata.values(), toolName, serverName);
  if (matches.length === 0) {
    return textResult(`Tool ${toolName} was not found`, { mode: "describe", error: "tool_not_found" });
  }
  if (matches.length > 1 && !serverName) {
    const disambiguation = matches.map((match) => `- ${match.serverName}`).join("\n");
    return textResult(`Tool ${toolName} exists on multiple servers. Pass server explicitly.\n${disambiguation}`, { mode: "describe", error: "ambiguous_tool" });
  }

  const tool = matches[0];
  const lines = [tool.name, `server: ${tool.serverName}`, "", tool.description || "(no description)"];
  if (tool.resourceUri) {
    lines.push("", `resource: ${tool.resourceUri}`);
  } else {
    lines.push("", "parameters:", formatSchema(tool.inputSchema));
  }
  return textResult(lines.join("\n"), { mode: "describe", tool: tool.name, server: tool.serverName });
}

export async function executeConnect(state: McpRuntimeState, serverName: string): Promise<ProxyResult> {
  if (!state.config.mcpServers[serverName]) {
    return textResult(`Unknown MCP server: ${serverName}`, { mode: "connect", error: "unknown_server" });
  }

  const connection = await lazyConnect(state, serverName);
  if (!connection) {
    const failedAgo = getFailureAgeSeconds(state, serverName);
    return textResult(`Failed to connect to ${serverName}${failedAgo !== null ? ` (failed ${failedAgo}s ago)` : ""}`, { mode: "connect", error: "connect_failed" });
  }
  if (connection.status === "unsupported-auth") {
    return textResult(connection.error ?? `Server ${serverName} uses unsupported auth`, { mode: "connect", error: "unsupported_auth" });
  }

  const metadata = state.toolMetadata.get(serverName) ?? [];
  return textResult(`Connected to ${serverName} (${metadata.length} tool(s))`, { mode: "connect", server: serverName, count: metadata.length });
}

export async function executeCall(
  state: McpRuntimeState,
  toolName: string,
  args: Record<string, unknown>,
  serverName?: string,
): Promise<ProxyResult> {
  const matches = findToolMatches(state.toolMetadata.values(), toolName, serverName);
  if (matches.length === 0) {
    return textResult(`Tool ${toolName} was not found`, { mode: "call", error: "tool_not_found" });
  }
  if (matches.length > 1 && !serverName) {
    const disambiguation = matches.map((match) => `- ${match.serverName}`).join("\n");
    return textResult(`Tool ${toolName} exists on multiple servers. Pass server explicitly.\n${disambiguation}`, { mode: "call", error: "ambiguous_tool" });
  }

  const tool = matches[0];
  const connection = await lazyConnect(state, tool.serverName);
  if (!connection) {
    return textResult(`Server ${tool.serverName} is not available`, { mode: "call", error: "server_unavailable" });
  }
  if (connection.status === "unsupported-auth") {
    return textResult(connection.error ?? `Server ${tool.serverName} uses unsupported auth`, { mode: "call", error: "unsupported_auth" });
  }

  try {
    if (tool.resourceUri) {
      const result = await state.manager.readResource(tool.serverName, tool.resourceUri);
      const content = (result.contents ?? []).map((entry) => ({
        type: "text" as const,
        text: "text" in entry ? entry.text : JSON.stringify(entry),
      }));
      return {
        content: content.length > 0 ? content : [{ type: "text", text: "(empty resource)" }],
        details: { mode: "call", server: tool.serverName, tool: tool.name },
      };
    }

    const result = await state.manager.callTool(tool.serverName, tool.originalName, args);
    const content = transformMcpContent((result.content ?? []) as McpContent[]);
    if (result.isError) {
      const text = content.filter((entry): entry is { type: "text"; text: string } => entry.type === "text").map((entry) => entry.text).join("\n") || "Tool execution failed";
      return textResult(`${text}\n\nExpected parameters:\n${formatSchema(tool.inputSchema)}`, { mode: "call", error: "tool_error", tool: tool.name });
    }
    return {
      content: content.length > 0 ? content : [{ type: "text", text: "(empty result)" }],
      details: { mode: "call", server: tool.serverName, tool: tool.name },
    };
  } catch (error) {
    return textResult(error instanceof Error ? error.message : String(error), { mode: "call", error: "call_failed", tool: tool.name });
  }
}
