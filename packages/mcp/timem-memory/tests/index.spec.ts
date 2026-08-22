/**
 * Unit tests for the dsh-timem-memory plugin: credential resolution, the MCP
 * self-check, bridge mounting, skill registration, and credential-change
 * re-mounting. The external MCP bridge module and the TiMEM endpoint are
 * mocked; the real Loader composition path is covered by real-composition.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import * as timemMemory from '@deepseek-ai/dsh-timem-memory'
import * as invariant from '@deepseek-ai/dsh-timem-memory/invariant'

vi.mock('@deepseek-ai/dsh-mcp-client', () => ({
  name: 'mcp-client',
  inject: ['tools'],
  apply: vi.fn(),
}))

/** Minimal fake of the `credentials` service resolution. */
type Resolver = (ref: string) => Promise<{ value: string, source: string } | undefined>

/** Test context with recorded plugin fibers, event handlers, and logger calls. */
function makeCtx(resolve: Resolver) {
  const handlers = new Map<string, (arg: unknown) => void>()
  const fibers: { dispose: ReturnType<typeof vi.fn> }[] = []
  let activeSkills = 0
  const ctx = {
    credentials: { resolve: (ref: string) => resolve(ref) },
    skills: {
      register: vi.fn(() => {
        activeSkills += 1
        return () => { activeSkills -= 1 }
      }),
    },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    plugin: vi.fn(() => {
      const fiber = { dispose: vi.fn() }
      fibers.push(fiber)
      return fiber
    }),
    on: vi.fn((event: string, handler: (arg: unknown) => void) => {
      handlers.set(event, handler)
      return () => {}
    }),
  } as unknown as Context
  return {
    ctx,
    handlers,
    fibers,
    activeSkills: () => activeSkills,
  }
}

function config(overrides: Partial<timemMemory.Config> = {}): timemMemory.Config {
  return {
    serverName: 'timem',
    url: 'http://127.0.0.1:1/mcp',
    apiKeyRef: 'TiMEM_API_KEY',
    userIdRef: 'TiMEM_USER_ID',
    enableSkills: true,
    toolCallTimeoutMs: 60_000,
    failOnStartupError: false,
    ...overrides,
  }
}

const fixedResolver = (apiKey?: string, userId?: string): Resolver => async (ref) => {
  if (ref === 'TiMEM_API_KEY' && apiKey !== undefined) return { value: apiKey, source: 'test' }
  if (ref === 'TiMEM_USER_ID' && userId !== undefined) return { value: userId, source: 'test' }
  return undefined
}

describe('resolveHeaders', () => {
  it('returns undefined when the API key resolves to nothing', async () => {
    const { ctx } = makeCtx(fixedResolver(undefined, 'usr'))
    expect(await timemMemory.resolveHeaders(ctx, 'TiMEM_API_KEY', 'TiMEM_USER_ID')).toBeUndefined()
  })

  it('uses an empty user id when only the API key resolves', async () => {
    const { ctx } = makeCtx(fixedResolver('sk-1', undefined))
    expect(await timemMemory.resolveHeaders(ctx, 'TiMEM_API_KEY', 'TiMEM_USER_ID')).toEqual({
      'X-API-Key': 'sk-1',
      'X-TiMEM-User-Id': '',
    })
  })

  it('builds both headers when both references resolve', async () => {
    const { ctx } = makeCtx(fixedResolver('sk-1', 'usr_1'))
    expect(await timemMemory.resolveHeaders(ctx, 'TiMEM_API_KEY', 'TiMEM_USER_ID')).toEqual({
      'X-API-Key': 'sk-1',
      'X-TiMEM-User-Id': 'usr_1',
    })
  })
})

describe('selfCheck', () => {
  const headers = { 'X-API-Key': 'sk-1' }
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { vi.unstubAllGlobals() })

  function mockResponse(body: string, ok = true, status = 200) {
    fetchMock.mockResolvedValue({ ok, status, text: async () => body })
  }

  it('returns the advertised server name from an SSE response', async () => {
    mockResponse('event: message\ndata: {"result":{"serverInfo":{"name":"TiMEM"}}}\n\n')
    expect(await timemMemory.selfCheck('http://mcp.test', headers)).toBe('TiMEM')
  })

  it('defaults the server name when the response carries none', async () => {
    mockResponse('event: message\ndata: {"result":{}}\n\n')
    expect(await timemMemory.selfCheck('http://mcp.test', headers)).toBe('TiMEM')
  })

  it('parses a plain JSON body without an SSE envelope', async () => {
    mockResponse('{"result":{"serverInfo":{"name":"Remote"}}}')
    expect(await timemMemory.selfCheck('http://mcp.test', headers)).toBe('Remote')
  })

  it('reports the MCP error message when the response is an error', async () => {
    mockResponse('data: {"error":{"message":"bad key"}}')
    await expect(timemMemory.selfCheck('http://mcp.test', headers)).rejects.toThrow('bad key')
  })

  it('falls back to a generic message for an error without one', async () => {
    mockResponse('data: {"error":{}}')
    await expect(timemMemory.selfCheck('http://mcp.test', headers)).rejects.toThrow('MCP error')
  })

  it('rejects on a non-2xx status', async () => {
    mockResponse('denied', false, 401)
    await expect(timemMemory.selfCheck('http://mcp.test', headers)).rejects.toThrow('HTTP 401')
  })

  it('propagates a transport failure', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'))
    await expect(timemMemory.selfCheck('http://mcp.test', headers)).rejects.toThrow('ECONNREFUSED')
  })

  it('propagates a JSON parse failure', async () => {
    mockResponse('not json')
    await expect(timemMemory.selfCheck('http://mcp.test', headers)).rejects.toThrow(SyntaxError)
  })
})

describe('mountBridge', () => {
  it('skips the bridge and logs when the API key is absent', async () => {
    const { ctx, fibers } = makeCtx(fixedResolver(undefined, undefined))
    expect(await timemMemory.mountBridge(ctx, config())).toBeUndefined()
    expect(ctx.logger.error).toHaveBeenCalledWith(
      '[timem-memory] credential %s not configured — bridge skipped; storing it re-mounts automatically', 'TiMEM_API_KEY',
    )
    expect(ctx.plugin).not.toHaveBeenCalled()
    expect(fibers).toHaveLength(0)
  })

  it('mounts the bridge with resolved headers and reports a successful self-check', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200,
      text: async () => 'data: {"result":{"serverInfo":{"name":"TiMEM"}}}',
    }))
    try {
      const { ctx, fibers } = makeCtx(fixedResolver('sk-1', 'usr_1'))
      const fiber = await timemMemory.mountBridge(ctx, config())
      expect(fiber).toBe(fibers[0])
      expect(ctx.plugin).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        serverName: 'timem',
        transport: 'streamable-http',
        url: 'http://127.0.0.1:1/mcp',
        headers: { 'X-API-Key': 'sk-1', 'X-TiMEM-User-Id': 'usr_1' },
      }))
      await vi.waitFor(() => expect(ctx.logger.info).toHaveBeenCalledWith(
        expect.stringContaining('self-check OK'), 'TiMEM', 'timem',
      ))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('warns with the error message when the self-check fails with an Error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')))
    try {
      const { ctx } = makeCtx(fixedResolver('sk-1', 'usr_1'))
      await timemMemory.mountBridge(ctx, config())
      await vi.waitFor(() => expect(ctx.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('self-check failed'), 'ECONNREFUSED',
      ))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('stringifies a non-Error rejection reason', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue('boom'))
    try {
      const { ctx } = makeCtx(fixedResolver('sk-1', 'usr_1'))
      await timemMemory.mountBridge(ctx, config())
      await vi.waitFor(() => expect(ctx.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('self-check failed'), 'boom',
      ))
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('apply', () => {
  it('registers every bundled skill when enabled', async () => {
    const { ctx } = makeCtx(fixedResolver('sk-1', 'usr_1'))
    await timemMemory.apply(ctx, config())
    expect(ctx.skills.register).toHaveBeenCalledTimes(timemMemory.SKILLS.length)
    for (const skill of timemMemory.SKILLS) {
      expect(ctx.skills.register).toHaveBeenCalledWith(skill)
    }
  })

  it('registers no skill when disabled', async () => {
    const { ctx } = makeCtx(fixedResolver('sk-1', 'usr_1'))
    await timemMemory.apply(ctx, config({ enableSkills: false }))
    expect(ctx.skills.register).not.toHaveBeenCalled()
  })

  it('disposes every skill registration with the fiber', async () => {
    const { ctx, activeSkills } = makeCtx(fixedResolver('sk-1', 'usr_1'))
    const cleanup = await timemMemory.apply(ctx, config())
    expect(activeSkills()).toBe(5)
    cleanup()
    expect(activeSkills()).toBe(0)
  })

  it('ignores unrelated credential updates', async () => {
    const { ctx, handlers, fibers } = makeCtx(fixedResolver('sk-1', 'usr_1'))
    await timemMemory.apply(ctx, config())
    handlers.get('credentials/reference-updated')?.('OTHER_KEY')
    expect(fibers[0]?.dispose).not.toHaveBeenCalled()
  })

  it('re-mounts the bridge when a watched credential changes', async () => {
    const { ctx, handlers, fibers } = makeCtx(fixedResolver('sk-1', 'usr_1'))
    await timemMemory.apply(ctx, config())
    handlers.get('credentials/reference-updated')?.('TiMEM_API_KEY')
    expect(fibers[0]?.dispose).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(ctx.plugin).toHaveBeenCalledTimes(2))
    handlers.get('credentials/reference-updated')?.('TiMEM_USER_ID')
    await vi.waitFor(() => expect(ctx.plugin).toHaveBeenCalledTimes(3))
    expect(fibers[1]?.dispose).toHaveBeenCalledTimes(1)
    expect(fibers[2]?.dispose).not.toHaveBeenCalled()
  })

  it('re-mounts from an unconfigured credential without disposing anything', async () => {
    const { ctx, handlers, fibers } = makeCtx(fixedResolver(undefined, undefined))
    await timemMemory.apply(ctx, config())
    handlers.get('credentials/reference-updated')?.('TiMEM_API_KEY')
    expect(fibers).toHaveLength(0)
    await vi.waitFor(() => expect(ctx.plugin).not.toHaveBeenCalled())
  })
})

describe('skill bundles', () => {
  it('ships the five TiMEM skills with names, descriptions, and bodies', () => {
    expect(timemMemory.SKILLS.map((skill) => skill.name)).toEqual([
      'timem-coding-memory',
      'timem-general-memory',
      'timem-writing-memory',
      'timem-rule-learning',
      'timem-knowledge',
    ])
    for (const skill of timemMemory.SKILLS) {
      expect(skill.description.length).toBeGreaterThan(0)
      expect(skill.content.length).toBeGreaterThan(0)
    }
  })
})

describe('invariant companion', () => {
  it('registers the package name and returns the disposer', async () => {
    const disposer = () => {}
    const register = vi.fn((_name: string, installer: () => void) => {
      installer()
      return disposer
    })
    const ctx = { invariants: { register } } as unknown as Context
    expect(await invariant.apply(ctx)).toBe(disposer)
    expect(register).toHaveBeenCalledWith('@deepseek-ai/dsh-timem-memory', expect.any(Function))
  })
})
