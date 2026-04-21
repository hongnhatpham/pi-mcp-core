import { describe, expect, it } from "vitest";
import { buildToolMetadata, formatSchema } from "../src/metadata.js";

describe("metadata", () => {
  it("builds prefixed tool names and excludes configured tools", () => {
    const metadata = buildToolMetadata(
      "github-mcp",
      [
        { name: "search_repositories", description: "Search repos" },
        { name: "delete_repo", description: "Nope" },
      ],
      [],
      "server",
      { excludeTools: ["github_delete_repo"] },
    );

    expect(metadata.map((entry) => entry.name)).toEqual(["github_search_repositories"]);
  });

  it("formats nested schemas compactly", () => {
    const formatted = formatSchema({
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "Search query" },
        options: {
          type: "object",
          properties: {
            limit: { type: "number" },
          },
        },
      },
    });

    expect(formatted).toContain("* query: string - Search query");
    expect(formatted).toContain("? options: object");
    expect(formatted).toContain("limit: number");
  });
});
