import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type { ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpResource, McpTool, ServerEntry, Transport } from "./types.js";

export type ConnectionStatus = "connected" | "unsupported-auth" | "closed";

export interface ServerConnection {
  client: Client;
  transport: Transport;
  definition: ServerEntry;
  tools: McpTool[];
  resources: McpResource[];
  lastUsedAt: number;
  inFlight: number;
  status: ConnectionStatus;
  error?: string;
}

const resolveEnv = (env?: Record<string, string>): Record<string, string> => {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) output[key] = value;
  }
  if (!env) return output;
  for (const [key, value] of Object.entries(env)) {
    output[key] = value.replace(/\$\{(\w+)\}/g, (_, name) => process.env[name] ?? "");
  }
  return output;
};

const resolveHeaders = (headers?: Record<string, string>): Record<string, string> | undefined => {
  if (!headers) return undefined;
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    output[key] = value.replace(/\$\{(\w+)\}/g, (_, name) => process.env[name] ?? "");
  }
  return output;
};

const isOAuthConfigured = (definition: ServerEntry): boolean => definition.auth === "oauth" || definition.oauth !== undefined;

export class McpServerManager {
  private connections = new Map<string, ServerConnection>();
  private connectPromises = new Map<string, Promise<ServerConnection>>();

  async connect(name: string, definition: ServerEntry): Promise<ServerConnection> {
    const pending = this.connectPromises.get(name);
    if (pending) return pending;

    const existing = this.connections.get(name);
    if (existing?.status === "connected") {
      existing.lastUsedAt = Date.now();
      return existing;
    }

    const promise = this.createConnection(name, definition);
    this.connectPromises.set(name, promise);

    try {
      const connection = await promise;
      this.connections.set(name, connection);
      return connection;
    } finally {
      this.connectPromises.delete(name);
    }
  }

  getConnection(name: string): ServerConnection | undefined {
    return this.connections.get(name);
  }

  getAllConnections(): Map<string, ServerConnection> {
    return new Map(this.connections);
  }

  private async createConnection(name: string, definition: ServerEntry): Promise<ServerConnection> {
    if (isOAuthConfigured(definition)) {
      return {
        client: new Client({ name: `pi-mcp-core-${name}`, version: "0.1.0" }),
        transport: new StdioClientTransport({ command: process.execPath, args: ["-e", "process.exit(0)"] }),
        definition,
        tools: [],
        resources: [],
        lastUsedAt: Date.now(),
        inFlight: 0,
        status: "unsupported-auth",
        error: "OAuth is not supported in pi-mcp-core v0",
      };
    }

    const client = new Client({ name: `pi-mcp-core-${name}`, version: "0.1.0" });
    const transport = await this.createTransport(definition);

    try {
      await client.connect(transport);
      const [tools, resources] = await Promise.all([
        this.fetchAllTools(client),
        this.fetchAllResources(client),
      ]);
      return {
        client,
        transport,
        definition,
        tools,
        resources,
        lastUsedAt: Date.now(),
        inFlight: 0,
        status: "connected",
      };
    } catch (error) {
      await client.close().catch(() => {});
      await transport.close().catch(() => {});

      if (error instanceof UnauthorizedError) {
        return {
          client,
          transport,
          definition,
          tools: [],
          resources: [],
          lastUsedAt: Date.now(),
          inFlight: 0,
          status: "unsupported-auth",
          error: "Server requires authentication. pi-mcp-core v0 supports bearer/header auth only.",
        };
      }

      throw error;
    }
  }

  private async createTransport(definition: ServerEntry): Promise<Transport> {
    if (definition.command) {
      return new StdioClientTransport({
        command: definition.command,
        args: definition.args ?? [],
        env: resolveEnv(definition.env),
        cwd: definition.cwd,
        stderr: definition.debug ? "inherit" : "ignore",
      });
    }

    if (!definition.url) {
      throw new Error("MCP server entry must define either command or url");
    }

    const headers = resolveHeaders(definition.headers) ?? {};
    if (definition.auth === "bearer") {
      const token = definition.bearerToken ?? (definition.bearerTokenEnv ? process.env[definition.bearerTokenEnv] : undefined);
      if (!token) throw new Error("Bearer auth configured but no token was provided");
      headers.Authorization = `Bearer ${token}`;
    }

    const requestInit = Object.keys(headers).length > 0 ? { headers } : undefined;
    const url = new URL(definition.url);
    const probe = new StreamableHTTPClientTransport(url, { requestInit });

    try {
      const client = new Client({ name: "pi-mcp-core-probe", version: "0.1.0" });
      await client.connect(probe);
      await client.close().catch(() => {});
      await probe.close().catch(() => {});
      return new StreamableHTTPClientTransport(url, { requestInit });
    } catch (error) {
      await probe.close().catch(() => {});
      if (error instanceof UnauthorizedError) {
        throw error;
      }
      return new SSEClientTransport(url, { requestInit });
    }
  }

  private async fetchAllTools(client: Client): Promise<McpTool[]> {
    const output: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const result = await client.listTools(cursor ? { cursor } : undefined);
      output.push(...(result.tools ?? []));
      cursor = result.nextCursor;
    } while (cursor);
    return output;
  }

  private async fetchAllResources(client: Client): Promise<McpResource[]> {
    try {
      const output: McpResource[] = [];
      let cursor: string | undefined;
      do {
        const result = await client.listResources(cursor ? { cursor } : undefined);
        output.push(...(result.resources ?? []));
        cursor = result.nextCursor;
      } while (cursor);
      return output;
    } catch {
      return [];
    }
  }

  touch(name: string): void {
    const connection = this.connections.get(name);
    if (connection) connection.lastUsedAt = Date.now();
  }

  incrementInFlight(name: string): void {
    const connection = this.connections.get(name);
    if (connection) connection.inFlight += 1;
  }

  decrementInFlight(name: string): void {
    const connection = this.connections.get(name);
    if (connection && connection.inFlight > 0) connection.inFlight -= 1;
  }

  isIdle(name: string, timeoutMs: number): boolean {
    const connection = this.connections.get(name);
    if (!connection || connection.status !== "connected") return false;
    if (connection.inFlight > 0) return false;
    return Date.now() - connection.lastUsedAt > timeoutMs;
  }

  async callTool(name: string, tool: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const connection = this.connections.get(name);
    if (!connection || connection.status !== "connected") {
      throw new Error(`Server ${name} is not connected`);
    }

    this.touch(name);
    this.incrementInFlight(name);
    try {
      return await connection.client.callTool({ name: tool, arguments: args }) as CallToolResult;
    } finally {
      this.decrementInFlight(name);
      this.touch(name);
    }
  }

  async readResource(name: string, uri: string): Promise<ReadResourceResult> {
    const connection = this.connections.get(name);
    if (!connection || connection.status !== "connected") {
      throw new Error(`Server ${name} is not connected`);
    }

    this.touch(name);
    this.incrementInFlight(name);
    try {
      return await connection.client.readResource({ uri });
    } finally {
      this.decrementInFlight(name);
      this.touch(name);
    }
  }

  async close(name: string): Promise<void> {
    const connection = this.connections.get(name);
    if (!connection) return;
    connection.status = "closed";
    this.connections.delete(name);
    await connection.client.close().catch(() => {});
    await connection.transport.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.connections.keys()].map((name) => this.close(name)));
  }
}
