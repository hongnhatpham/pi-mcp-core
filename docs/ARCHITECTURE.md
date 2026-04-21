# pi-mcp-core architecture

## Positioning

Pi explicitly keeps MCP out of core and encourages extensions/packages instead. `pi-mcp-core` takes that seriously: it is not trying to turn Pi into Cursor, Claude Desktop, or a general MCP control center.

The design goal is narrower:

> Give Pi a small, dependable MCP substrate that feels native to Pi.

That means:

- small prompt footprint
- strong defaults
- lazy connections
- boring cache and lifecycle behavior
- clean extension/package boundaries

## Product shape

`pi-mcp-core` is a Pi package with one extension.

### Included in v0

1. **Config loading**
   - `~/.pi/agent/mcp.json`
   - optional project override at `.pi/mcp.json`
   - optional `--mcp-config /path/to/file.json`

2. **Connection manager**
   - stdio servers
   - HTTP servers via Streamable HTTP with SSE fallback
   - bearer/header auth only
   - deduplicated concurrent connects

3. **Metadata cache**
   - persistent cache at `~/.pi/agent/mcp-cache.json`
   - stores tools/resources per server
   - keyed by a stable hash of server identity fields

4. **Lifecycle management**
   - `lazy`, `eager`, `keep-alive`
   - idle shutdown
   - health-check reconnects for keep-alive servers

5. **Proxy tool**
   - one `mcp` tool for status, list, search, describe, connect, and call
   - typed `mode` field instead of precedence-by-optional-fields

6. **Optional direct tools**
   - register selected MCP tools individually from cached metadata
   - direct tools are opt-in and intentionally secondary to the proxy

7. **Minimal commands**
   - `/mcp`
   - `/mcp reconnect [server]`
   - `/mcp reload`

### Explicitly excluded from v0

1. OAuth login flows
2. MCP UI/AppBridge/browser rendering
3. importers from Claude/Cursor/Codex configs
4. interactive control panels
5. per-tool policy editors
6. subagent-specific integrations

Those are valid features, but they are not core.

## Why this split

The existing `pi-mcp-adapter` proves that rich MCP support is possible in Pi, but it also demonstrates the trap: once you add auth UX, UI hosting, config importers, visual panels, and per-tool management, the package stops being a "core layer" and becomes a full MCP shell.

`pi-mcp-core` chooses a stricter boundary:

- **core package**: connection, cache, lifecycle, tool bridge
- **optional companion packages**: auth UX, MCP UI, advanced admin UX

## Config model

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
      "lifecycle": "lazy",
      "directTools": false
    }
  }
}
```

### Server fields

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

### Global settings

- `toolPrefix: "server" | "short" | "none"`
- `idleTimeout: number`
- `disableProxyTool: boolean`
- `directTools: boolean | string[]`

## Tool surface

The primary surface is a single Pi tool:

```ts
mcp({ mode: "status" })
mcp({ mode: "search", query: "screenshot" })
mcp({ mode: "list", server: "chrome-devtools" })
mcp({ mode: "describe", tool: "chrome_devtools_take_screenshot" })
mcp({ mode: "connect", server: "chrome-devtools" })
mcp({ mode: "call", tool: "chrome_devtools_take_screenshot", arguments: { fullPage: true } })
```

This is intentionally different from a looser object shape where many optional fields compete. `mode` makes the tool more explicit, easier to document, and easier to validate.

## Direct tools

Direct tools are useful but expensive in prompt tokens. So the system treats them as an optimization, not the default model.

### Rules

- proxy tool is always the default path
- direct tools are registered only from cached metadata
- direct tools never require a live server at startup
- direct tools must not collide with Pi built-ins
- if cache is missing, the proxy still works and the cache gets populated after connect/call

This means the first session may still be proxy-only. That is acceptable. Simplicity beats magic.

## Resource handling

MCP resources are exposed as synthetic read tools named:

- `get_<resource_name>` before prefixing

Example:

- resource `Design Doc` on server `figma` becomes `figma_get_design_doc` with `toolPrefix: "server"`

Resources are searchable and describable through the proxy and can optionally become direct tools.

## Internal modules

### `src/config.ts`
Loads and validates config from user/project/flag sources.

### `src/types.ts`
Shared types and small helpers:
- server definitions
- cache records
- formatted tool names
- action enums

### `src/cache.ts`
Persistent metadata cache and stable config hashing.

### `src/server-manager.ts`
Owns live MCP connections and transport negotiation.

### `src/lifecycle.ts`
Keep-alive reconnects, idle shutdown, and graceful cleanup.

### `src/metadata.ts`
Converts MCP tool/resource metadata into Pi-facing metadata.

### `src/proxy-tool.ts`
Implements `status`, `list`, `search`, `describe`, `connect`, and `call`.

### `src/direct-tools.ts`
Computes opt-in direct tool registrations from cache and creates their executors.

### `src/index.ts`
Pi extension entrypoint.

## Startup sequence

1. load config
2. load metadata cache
3. register direct tools from cache when available
4. register proxy tool and commands
5. on `session_start`:
   - create manager/lifecycle state
   - rebuild searchable metadata from cache
   - eagerly connect `eager` and `keep-alive` servers
   - start health checks
6. on `session_shutdown`:
   - flush cache
   - close transports
   - stop health checks

## Failure model

### Connection failures

- lazy connect failures are cached in-memory with short backoff
- proxy tool returns a compact failure summary
- direct tools surface server-not-available errors without poisoning the session

### Cache failures

- bad cache files are ignored and replaced on next successful metadata refresh
- the system must remain functional without cache

### Auth failures

For v0, bearer/header auth is supported.
OAuth is explicitly unsupported and should fail fast with a crisp message.

## Why no OAuth in v0

OAuth is not a tiny add-on. It drags in:

- callback server lifecycle
- browser launching
- token persistence
- token refresh
- state/csrf handling
- interactive vs non-interactive branching

That is a separate feature set. It deserves a separate package or a v1 milestone, not a rushed "core" implementation.

## Compatibility strategy

The config shape intentionally overlaps with existing Pi MCP extensions where it is cheap and sensible:

- same `mcpServers` root key
- same lifecycle names
- same `toolPrefix`, `directTools`, `excludeTools`, `exposeResources`

That gives users a migration path without inheriting every feature or every compatibility wart.

## v1 follow-ups

1. OAuth companion package
2. richer `/mcp` diagnostics
3. optional config importers from other tools
4. optional MCP UI support package
5. session-aware direct-tool refresh without restart if Pi eventually supports it cleanly

## Recommendation

Ship `pi-mcp-core` as:

- one small Pi package
- one focused extension
- strong docs
- tests around config, cache, naming, and proxy behavior

Do less, better.
