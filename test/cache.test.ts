import { describe, expect, it } from "vitest";
import { computeServerHash, isServerCacheValid, reconstructToolMetadata } from "../src/cache.js";

describe("cache helpers", () => {
  it("changes hash when identity fields change", () => {
    const a = computeServerHash({ command: "npx", args: ["-y", "demo"] });
    const b = computeServerHash({ command: "npx", args: ["-y", "demo2"] });
    expect(a).not.toBe(b);
  });

  it("validates cache entries against server config", () => {
    const definition = { command: "npx", args: ["-y", "demo"] };
    const entry = {
      configHash: computeServerHash(definition),
      tools: [],
      resources: [],
      cachedAt: Date.now(),
    };
    expect(isServerCacheValid(entry, definition)).toBe(true);
    expect(isServerCacheValid({ ...entry, configHash: "bad" }, definition)).toBe(false);
  });

  it("reconstructs tool metadata including resources", () => {
    const definition = { exposeResources: true };
    const metadata = reconstructToolMetadata(
      "demo",
      {
        configHash: "x",
        cachedAt: Date.now(),
        tools: [{ name: "take_screenshot", description: "Screenshot" }],
        resources: [{ uri: "file://doc", name: "Design Doc", description: "Read me" }],
      },
      "server",
      definition,
    );

    expect(metadata.map((entry) => entry.name)).toEqual(["demo_take_screenshot", "demo_get_design_doc"]);
  });
});
