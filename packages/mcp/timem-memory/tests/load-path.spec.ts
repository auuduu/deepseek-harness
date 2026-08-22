/**
 * Real-load-path guard for @deepseek-ai/dsh-timem-memory. The plugin is a
 * NAMESPACE plugin with `inject` — a stray `export default apply` would make
 * the cordis Loader's `unwrapExports` collapse the module to the bare `apply`
 * function, DROPPING `inject` (postmortem 0001).
 */
import { describe, expect, it } from 'vitest'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as timemMemory from '@deepseek-ai/dsh-timem-memory'

describe('dsh-timem-memory real-load-path guard', () => {
  it('has no default export and keeps name/inject/Config through unwrapExports', () => {
    expect('default' in timemMemory).toBe(false)

    const loader = Object.create(Loader.prototype) as Loader
    const unwrapped = loader.unwrapExports(timemMemory) as Record<string, unknown>
    expect(unwrapped).toBe(timemMemory)
    expect(unwrapped.name).toBe('timem-memory')
    expect(unwrapped.inject).toEqual(['credentials', 'skills'])
    expect(typeof unwrapped.apply).toBe('function')
    expect(unwrapped.Config).toBeDefined()
  })
})
