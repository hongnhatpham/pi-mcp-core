import { describe, expect, it } from "vitest";
import { executeDescribe, executeSearch, executeStatus } from "../src/proxy-tool.js";
import type { McpRuntimeState } from "../src/state.js";

const makeState = (): McpRuntimeState => ({
  config: {
    mcpServers: {
      demo: { command: "npx" },
      other: { command: "npx" },
    },
  },
  manager: {
    getConnection: () => undefined,
  } as never,
  lifecycle: {} as never,
  toolMetadata: new Map([
    [
      "demo",
      [
        {
          name: "demo_take_screenshot",
          originalName: "take_screenshot",
          serverName: "demo",
          description: "Take a screenshot",
          inputSchema: { type: "object", properties: { fullPage: { type: "boolean" } } },
        },
      ],
    ],
    [
      "other",
      [
        {
          name: "other_read_page",
          originalName: "read_page",
          serverName: "other",
          description: "Read page text",
        },
      ],
    ],
  ]),
  failureTracker: new Map(),
});

describe("proxy tool helpers", () => {
  it("returns status output", () => {
    const result = executeStatus(makeState());
    expect(result.content[0].type).toBe("text");
    if (result.content[0].type === "text") {
      expect(result.content[0].text).toContain("2 cached tool(s)");
    }
  });

  it("searches across cached metadata", () => {
    const result = executeSearch(makeState(), "screenshot");
    if (result.content[0].type !== "text") throw new Error("expected text");
    expect(result.content[0].text).toContain("demo_take_screenshot");
  });

  it("describes a cached tool", () => {
    const result = executeDescribe(makeState(), "demo_take_screenshot");
    if (result.content[0].type !== "text") throw new Error("expected text");
    expect(result.content[0].text).toContain("server: demo");
    expect(result.content[0].text).toContain("fullPage");
  });
});
