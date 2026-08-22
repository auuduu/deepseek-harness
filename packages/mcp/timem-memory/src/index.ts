/**
 * TiMEM long-term memory integration: one cordis entry mounts both halves of
 * the integration. The TiMEM MCP bridge is mounted through
 * `@deepseek-ai/dsh-mcp-client` with credentials resolved from
 * `ctx.credentials`, so no configuration file carries a secret and a committed
 * credential change re-mounts the bridge without a harness restart. The
 * bundled memory skills are registered on `ctx.skills` (runtime layer,
 * rank 250), so the model follows the per-turn search-then-create memory
 * workflow whenever the `mcp__timem__*` tools are visible.
 *
 * Namespace plugin (named exports, no default export). Lifecycle is
 * effect-scoped: disposal disconnects the bridge and unregisters the skills.
 *
 * @module @deepseek-ai/dsh-timem-memory
 */

import type { Context, Fiber } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import * as mcpClient from '@deepseek-ai/dsh-mcp-client'
// Side-effect type import: declaration-merges `ctx.skills` onto Context.
import type {} from '@deepseek-ai/dsh-skill'
import { SKILLS } from './skills.ts'

export type { SkillBundle } from './skills.ts'
export { SKILLS } from './skills.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'timem-memory'

/** Services required by this plugin. */
export const inject = ['credentials', 'skills']

/** Default TiMEM cloud MCP endpoint. */
export const DEFAULT_URL = 'https://api.timem.cloud/mcp'

/** Default `ctx.credentials` reference resolving to the TiMEM API key. */
export const DEFAULT_API_KEY_REF = 'TiMEM_API_KEY'

/** Default `ctx.credentials` reference resolving to the TiMEM user id. */
export const DEFAULT_USER_ID_REF = 'TiMEM_USER_ID'

/** Default per-call timeout passed through to the bridge (ms). */
export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60_000

/** Config for one TiMEM memory integration instance. */
export interface Config {
  /** MCP namespace for model-facing tool names (`mcp__<serverName>__<tool>`). */
  serverName: string
  /** TiMEM MCP endpoint URL. */
  url: string
  /** `ctx.credentials` reference resolving to the TiMEM API key. */
  apiKeyRef: string
  /** `ctx.credentials` reference resolving to the TiMEM user id. */
  userIdRef: string
  /** Register the bundled memory skills on `ctx.skills`. */
  enableSkills: boolean
  /** Per-call timeout for bridge tool calls (ms). */
  toolCallTimeoutMs: number
  /** Reject plugin activation when the initial bridge connection fails. */
  failOnStartupError: boolean
}

/** Schemastery schema validating the plugin config. */
export const Config: z<Config> = z.object({
  serverName: z.string().pattern(/^[A-Za-z0-9_-]{1,32}$/).default('timem'),
  url: z.string().default(DEFAULT_URL),
  apiKeyRef: z.string().default(DEFAULT_API_KEY_REF),
  userIdRef: z.string().default(DEFAULT_USER_ID_REF),
  enableSkills: z.boolean().default(true),
  toolCallTimeoutMs: z.number().default(DEFAULT_TOOL_CALL_TIMEOUT_MS),
  failOnStartupError: z.boolean().default(false),
})

/**
 * Resolve the TiMEM credential references and build the bridge HTTP headers.
 * An absent API key is reported by the caller instead of failing here.
 * @param ctx - plugin context exposing the `credentials` service
 * @param apiKeyRef - credential reference for the API key
 * @param userIdRef - credential reference for the user id
 * @returns the header map, or undefined when the API key resolves to nothing
 */
export async function resolveHeaders(ctx: Context, apiKeyRef: string, userIdRef: string): Promise<Record<string, string> | undefined> {
  const apiKey = await ctx.credentials.resolve(credentialRef(apiKeyRef))
  if (!apiKey) return undefined
  const userId = await ctx.credentials.resolve(credentialRef(userIdRef))
  return { 'X-API-Key': apiKey.value, 'X-TiMEM-User-Id': userId?.value ?? '' }
}

/**
 * Perform a one-shot MCP `initialize` handshake against the endpoint with the
 * resolved credentials, so a boot log line reports whether the bridge can
 * reach TiMEM before the model ever tries a tool.
 * @param url - MCP endpoint URL
 * @param headers - authentication headers
 * @returns the server name advertised by the handshake
 */
export async function selfCheck(url: string, headers: Record<string, string>): Promise<string> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'dsh-timem-memory', version: '0.1.0' },
      },
    }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const text = await response.text()
  const match = /data:\s*(\{[\s\S]*\})/.exec(text)
  const payload = JSON.parse(match?.[1] ?? text) as { error?: { message?: string }, result?: { serverInfo?: { name?: string } } }
  if (payload.error) throw new Error(payload.error.message ?? 'MCP error')
  return payload.result?.serverInfo?.name ?? 'TiMEM'
}

/**
 * Mount the MCP bridge plugin with credentials resolved from `ctx.credentials`
 * and start the asynchronous connectivity self-check.
 * @param ctx - plugin context
 * @param config - validated plugin config
 * @returns the bridge fiber, or undefined when the API key resolves to nothing
 */
export async function mountBridge(ctx: Context, config: Config): Promise<Fiber | undefined> {
  const headers = await resolveHeaders(ctx, config.apiKeyRef, config.userIdRef)
  if (!headers) {
    ctx.logger.error('[timem-memory] credential %s not configured — bridge skipped; storing it re-mounts automatically', config.apiKeyRef)
    return undefined
  }
  const bridge = ctx.plugin(mcpClient, {
    serverName: config.serverName,
    transport: 'streamable-http',
    url: config.url,
    headers,
    toolCallTimeoutMs: config.toolCallTimeoutMs,
    failOnStartupError: config.failOnStartupError,
  })
  ctx.logger.info('[timem-memory] mounted TiMEM bridge %s under serverName %s', config.url, config.serverName)
  void selfCheck(config.url, headers).then(
    (server) => ctx.logger.info('[timem-memory] self-check OK: %s reachable — tools appear as mcp__%s__*', server, config.serverName),
    (error: unknown) => ctx.logger.warn('[timem-memory] self-check failed: %s', error instanceof Error ? error.message : String(error)),
  )
  return bridge
}

/**
 * Plugin entry: register the bundled skills, mount the bridge, and re-mount it
 * when a watched credential reference changes.
 * @param ctx - plugin context
 * @param config - validated plugin config
 */
/**
 * Plugin entry: register the bundled skills, mount the bridge, and re-mount it
 * when a watched credential reference changes.
 * @param ctx - plugin context
 * @param config - validated plugin config
 * @returns the effect body disposing every skill registration on unload
 */
export async function apply(ctx: Context, config: Config): Promise<() => void> {
  const skillDisposers: Array<() => void> = []
  if (config.enableSkills) {
    for (const skill of SKILLS) skillDisposers.push(ctx.skills.register(skill))
  }
  let bridge = await mountBridge(ctx, config)
  ctx.on('credentials/reference-updated', (ref: string) => {
    if (ref !== config.apiKeyRef && ref !== config.userIdRef) return
    ctx.logger.info('[timem-memory] credential %s updated — re-mounting bridge', ref)
    bridge?.dispose()
    void mountBridge(ctx, config).then((next) => {
      bridge = next
    })
  })
  return () => {
    for (const disposer of skillDisposers) disposer()
  }
}
