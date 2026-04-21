import { describe, expect, it } from "vitest";
import { validateConfig } from "../src/config.js";

describe("validateConfig", () => {
  it("accepts a minimal stdio server", () => {
    const config = validateConfig({
      settings: { toolPrefix: "server", idleTimeout: 10 },
      mcpServers: {
        demo: {
          command: "npx",
          args: ["-y", "demo-mcp"],
          lifecycle: "lazy",
        },
      },
    });

    expect(config.mcpServers.demo.command).toBe("npx");
    expect(config.settings?.toolPrefix).toBe("server");
  });

  it("rejects malformed settings", () => {
    expect(() => validateConfig({ settings: { toolPrefix: "wrong" }, mcpServers: {} })).toThrow(/toolPrefix/);
  });

  it("rejects malformed server arrays", () => {
    expect(() => validateConfig({ mcpServers: { demo: { args: [1] } } })).toThrow(/args/);
  });
});
