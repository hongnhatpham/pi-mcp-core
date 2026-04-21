import type { LifecycleMode, ServerEntry } from "./types.js";
import type { McpServerManager } from "./server-manager.js";

export class McpLifecycleManager {
  private keepAliveServers = new Map<string, ServerEntry>();
  private allServers = new Map<string, ServerEntry>();
  private serverIdleTimeouts = new Map<string, number>();
  private healthCheckInterval?: NodeJS.Timeout;
  private globalIdleTimeoutMs = 10 * 60 * 1000;
  private onReconnect?: (serverName: string) => void;
  private onIdleShutdown?: (serverName: string) => void;

  constructor(private manager: McpServerManager) {}

  registerServer(name: string, definition: ServerEntry): void {
    this.allServers.set(name, definition);
    const lifecycle = definition.lifecycle ?? "lazy" satisfies LifecycleMode;
    if (lifecycle === "keep-alive") {
      this.keepAliveServers.set(name, definition);
    }
    const idleTimeout = definition.idleTimeout ?? (lifecycle === "eager" ? 0 : undefined);
    if (idleTimeout !== undefined) {
      this.serverIdleTimeouts.set(name, idleTimeout * 60 * 1000);
    }
  }

  setGlobalIdleTimeout(minutes: number): void {
    this.globalIdleTimeoutMs = minutes * 60 * 1000;
  }

  setReconnectCallback(callback: (serverName: string) => void): void {
    this.onReconnect = callback;
  }

  setIdleShutdownCallback(callback: (serverName: string) => void): void {
    this.onIdleShutdown = callback;
  }

  startHealthChecks(intervalMs = 30_000): void {
    this.healthCheckInterval = setInterval(() => {
      void this.checkConnections();
    }, intervalMs);
    this.healthCheckInterval.unref();
  }

  private getIdleTimeout(serverName: string): number {
    return this.serverIdleTimeouts.get(serverName) ?? this.globalIdleTimeoutMs;
  }

  private async checkConnections(): Promise<void> {
    for (const [serverName, definition] of this.keepAliveServers) {
      const connection = this.manager.getConnection(serverName);
      if (!connection || connection.status !== "connected") {
        try {
          const next = await this.manager.connect(serverName, definition);
          if (next.status === "connected") {
            this.onReconnect?.(serverName);
          }
        } catch {
          // best-effort reconnect
        }
      }
    }

    for (const [serverName] of this.allServers) {
      if (this.keepAliveServers.has(serverName)) continue;
      const timeout = this.getIdleTimeout(serverName);
      if (timeout <= 0) continue;
      if (this.manager.isIdle(serverName, timeout)) {
        await this.manager.close(serverName);
        this.onIdleShutdown?.(serverName);
      }
    }
  }

  async gracefulShutdown(): Promise<void> {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = undefined;
    }
    await this.manager.closeAll();
  }
}
