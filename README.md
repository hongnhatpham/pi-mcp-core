# pi-mcp-core

Lean MCP core support for [Pi](https://github.com/badlogic/pi-mono/).

`pi-mcp-core` is a clean-room Pi package that adds the essential pieces of MCP support without trying to become a full MCP platform inside Pi.

## Goals

- Keep Pi's default prompt/tool surface small
- Support stdio and HTTP MCP servers
- Prefer a single proxy tool for discovery and calls
- Allow optional direct-tool registration for curated tools
- Cache MCP metadata so Pi can search/describe tools before a live connection exists
- Stay small enough to plausibly feel like first-party Pi behavior

## Non-goals for v0

- OAuth flows
- MCP UI / AppBridge rendering
- Cross-agent config importers
- Interactive TUI control panels
- Policy editors and rich management UX

Those can come later as separate packages or optional add-ons.

## Planned config

```json
{
  "settings": {
    "toolPrefix": "server",
    "idleTimeout": 10,
    "disableProxyTool": false
  },
  "mcpServers": {
    "chrome-devtools": {
      "command": "npx",
      "args": ["-y", "chrome-devtools-mcp@latest"],
      "lifecycle": "lazy"
    },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_TOKEN}"
      },
      "lifecycle": "keep-alive",
      "directTools": ["search_repositories", "get_file_contents"]
    }
  }
}
```

## Planned interface

### Tool

```ts
mcp({ mode: "status" })
mcp({ mode: "search", query: "screenshot" })
mcp({ mode: "list", server: "chrome-devtools" })
mcp({ mode: "describe", tool: "chrome_devtools_take_screenshot" })
mcp({ mode: "connect", server: "chrome-devtools" })
mcp({ mode: "call", tool: "chrome_devtools_take_screenshot", arguments: { fullPage: true } })
```

### Commands

- `/mcp`
- `/mcp reconnect [server]`
- `/mcp reload`

## Status

Architecture first, then implementation.
