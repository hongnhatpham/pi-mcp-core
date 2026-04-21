import type { McpConfig, ToolMetadata } from "./types.js";
import type { McpLifecycleManager } from "./lifecycle.js";
import type { McpServerManager } from "./server-manager.js";

export interface McpRuntimeState {
  config: McpConfig;
  manager: McpServerManager;
  lifecycle: McpLifecycleManager;
  toolMetadata: Map<string, ToolMetadata[]>;
  failureTracker: Map<string, number>;
}
