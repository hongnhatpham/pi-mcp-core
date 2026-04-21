import type { McpResource, McpTool, ServerEntry, ToolMetadata, ToolPrefix } from "./types.js";
import { formatResourceToolBaseName, formatToolName, isToolExcluded } from "./types.js";

export function buildToolMetadata(
  serverName: string,
  tools: McpTool[],
  resources: McpResource[],
  prefix: ToolPrefix,
  definition: Pick<ServerEntry, "excludeTools" | "exposeResources">,
): ToolMetadata[] {
  const metadata: ToolMetadata[] = [];

  for (const tool of tools) {
    if (!tool?.name) continue;
    const formatted = formatToolName(tool.name, serverName, prefix);
    if (isToolExcluded(tool.name, formatted, definition.excludeTools)) continue;

    metadata.push({
      name: formatted,
      originalName: tool.name,
      serverName,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema,
    });
  }

  if (definition.exposeResources !== false) {
    for (const resource of resources) {
      if (!resource?.name || !resource?.uri) continue;
      const baseName = formatResourceToolBaseName(resource.name);
      const formatted = formatToolName(baseName, serverName, prefix);
      if (isToolExcluded(baseName, formatted, definition.excludeTools)) continue;

      metadata.push({
        name: formatted,
        originalName: baseName,
        serverName,
        description: resource.description ?? `Read resource: ${resource.uri}`,
        resourceUri: resource.uri,
      });
    }
  }

  return metadata;
}

export function findToolMatches(metadata: Iterable<ToolMetadata[]>, toolName: string, serverName?: string): ToolMetadata[] {
  const matches: ToolMetadata[] = [];
  for (const bucket of metadata) {
    for (const tool of bucket) {
      if (tool.name !== toolName) continue;
      if (serverName && tool.serverName !== serverName) continue;
      matches.push(tool);
    }
  }
  return matches;
}

const summarizeSimpleType = (schema: Record<string, unknown>): string => {
  if (Array.isArray(schema.enum)) {
    return `enum(${schema.enum.map((value) => JSON.stringify(value)).join(", ")})`;
  }
  if (typeof schema.type === "string") {
    if (schema.type === "array" && schema.items && typeof schema.items === "object") {
      return `array<${summarizeSimpleType(schema.items as Record<string, unknown>)}>`;
    }
    return schema.type;
  }
  if (schema.properties && typeof schema.properties === "object") {
    return "object";
  }
  return "unknown";
};

export function formatSchema(schema: unknown, indent = ""): string {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return `${indent}(unknown schema)`;
  }

  const object = schema as Record<string, unknown>;
  const properties = object.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) {
    return `${indent}${summarizeSimpleType(object)}`;
  }

  const required = new Set(Array.isArray(object.required) ? object.required.filter((entry): entry is string => typeof entry === "string") : []);
  const lines: string[] = [];

  for (const [key, value] of Object.entries(properties as Record<string, unknown>)) {
    const propertySchema = value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
    const marker = required.has(key) ? "*" : "?";
    const description = typeof propertySchema.description === "string" ? ` - ${propertySchema.description}` : "";
    lines.push(`${indent}${marker} ${key}: ${summarizeSimpleType(propertySchema)}${description}`);

    if (propertySchema.type === "object" && propertySchema.properties && typeof propertySchema.properties === "object") {
      lines.push(formatSchema(propertySchema, `${indent}  `));
    }
  }

  return lines.length > 0 ? lines.join("\n") : `${indent}object`;
}
