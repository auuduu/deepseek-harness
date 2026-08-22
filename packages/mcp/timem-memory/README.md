# @deepseek-ai/dsh-timem-memory

English | [中文](README.zh.md)

TiMEM long-term memory integration. One plugin entry mounts the TiMEM MCP bridge through [`@deepseek-ai/dsh-mcp-client`](../mcp-client/README.md) and registers five bundled memory skills on `ctx.skills`, so the model runs the per-turn search-then-create memory workflow whenever the bridge tools are visible.

## Usage

One plugin instance in `cordis.yml`:

```yaml
- id: timem-memory
  name: '@deepseek-ai/dsh-timem-memory'
```

Credentials are resolved from `ctx.credentials` at activation, never written into configuration: the reference `TiMEM_API_KEY` resolves to the TiMEM API key and `TiMEM_USER_ID` to the TiMEM user id (both from the TiMEM console). A committed credential change re-mounts the bridge automatically.

The bridge registers the TiMEM tools under `mcp__timem__*` (`search_memories`, `create_memory`, the rule-learning set, and the knowledge-base set), and the bundled skills teach the model when to call them.

## Config

| Field | Default | Description |
|---|---|---|
| `serverName` | `timem` | Namespace for model-facing tool names; `[A-Za-z0-9_-]{1,32}` |
| `url` | `https://api.timem.cloud/mcp` | TiMEM MCP endpoint |
| `apiKeyRef` | `TiMEM_API_KEY` | `ctx.credentials` reference for the API key |
| `userIdRef` | `TiMEM_USER_ID` | `ctx.credentials` reference for the user id |
| `enableSkills` | `true` | Register the bundled memory skills on `ctx.skills` |
| `toolCallTimeoutMs` | `60000` | Passed through to the bridge |
| `failOnStartupError` | `false` | Passed through to the bridge |

## Behavior

On activation the plugin resolves both credential references; an absent API key skips the bridge with an error log and leaves the skills registered. The bridge is mounted with streamable HTTP headers `X-API-Key` and `X-TiMEM-User-Id`, and a one-shot MCP `initialize` handshake reports a status line in the log (`self-check OK` or `self-check failed`) without blocking activation. `credentials/updated` events for either reference dispose the current bridge and mount a new one.

## Services consumed

| Service | Usage |
|---|---|
| `ctx.credentials` | Resolve the API key and user id references |
| `ctx.skills` | Register the five bundled skills (runtime layer) |

## Model Experience

### Bundled skills

Five runtime skills join the model-facing catalog: `timem-coding-memory`, `timem-general-memory`, `timem-writing-memory`, `timem-rule-learning`, and `timem-knowledge`. Each body carries its own availability check, so a host without the bridge tools is told to skip the workflow instead of guessing tool names.

### Bridge tools

The mounted bridge exposes the same tool surface as any `dsh-mcp-client` instance; see that package for tool naming, token cost, and KV-cache behavior.

## Known Limitations and Deferred Work

- **Self-check is informational** — a failed handshake logs a warning but never rejects activation, so a misconfigured credential surfaces as a missing tool set rather than a boot failure.
- **Skills are embedded constants** — editing a bundled skill requires rebuilding this package; the registry's runtime layer makes file-based overrides of the same names win on rank, so project- or user-level copies replace the shipped body.
- **Bridge re-mount re-runs discovery** — a credential change replaces the bridge instance, so any in-flight tool call from the previous instance fails instead of completing.
