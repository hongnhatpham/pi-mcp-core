# pi-mcp-core

Lean MCP core support for [Pi](https://github.com/badlogic/pi-mono/).

`pi-mcp-core` is a clean-room Pi package that adds the essential pieces of MCP support without trying to become a full MCP platform inside Pi.

## What v0 does

- supports **stdio** MCP servers
- supports **HTTP** MCP servers with **Streamable HTTP** first and **SSE fallback**
- prefers a single **`mcp` proxy tool** for status, search, describe, connect, and call
- supports optional **direct tools** from cached metadata
- persists MCP metadata to `~/.pi/agent/mcp-cache.json`
- supports `lazy`, `eager`, and `keep-alive` lifecycles
- loads config from:
  - `~/.pi/agent/mcp.json`
  - `.pi/mcp.json`
  - `--mcp-config /path/to/file.json`

## What v0 does not do

- OAuth flows
- MCP UI / AppBridge rendering
- cross-agent config importers
- interactive TUI control panels
- policy editors and rich management UX

Those are intentionally left for follow-up packages or later milestones.

## Install

```bash
pi install git:https://github.com/hongnhatpham/pi-mcp-core
```

Or use it locally from a checkout:

```bash
pi install /absolute/path/to/pi-mcp-core
```

## Config

Create `~/.pi/agent/mcp.json`:

```json
{
  "settings": {
    "toolPrefix": "server",
    "idleTimeout": 10,
    "disableProxyTool": false,
    "directTools": false
  },
  "mcpServers": {
    "chrome-devtools": {
      "command": "npx",
      "args": ["-y", "chrome-devtools-mcp@latest"],
      "lifecycle": "lazy"
    },
    "github": {
      "url": "https://example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${GITHUB_TOKEN}"
      },
      "lifecycle": "keep-alive",
      "directTools": ["search_repositories", "get_file_contents"]
    }
  }
}
```

### Supported server fields

- `command`, `args`, `env`, `cwd`
- `url`, `headers`
- `auth: "bearer" | false`
- `bearerToken`, `bearerTokenEnv`
- `lifecycle: "lazy" | "eager" | "keep-alive"`
- `idleTimeout`
- `directTools: boolean | string[]`
- `excludeTools: string[]`
- `exposeResources: boolean`
- `debug: boolean`

### Supported global settings

- `toolPrefix: "server" | "short" | "none"`
- `idleTimeout: number`
- `disableProxyTool: boolean`
- `directTools: boolean | string[]`

## Tool interface

```ts
mcp({ mode: "status" })
mcp({ mode: "search", query: "screenshot" })
mcp({ mode: "list", server: "chrome-devtools" })
mcp({ mode: "describe", tool: "chrome_take_screenshot" })
mcp({ mode: "connect", server: "chrome-devtools" })
mcp({ mode: "call", tool: "chrome_take_screenshot", arguments: { fullPage: true } })
```

## Commands

- `/mcp`
- `/mcp reconnect [server]`
- `/mcp reload`

## Development

```bash
npm install
npm run check
npm test
```

## Architecture

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).
