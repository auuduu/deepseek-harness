/**
 * Real-composition test: boots the plugin through the Cordis Loader from a
 * real `cordis.yml` with the real skill registry, and asserts the bundled
 * skills appear in the model-facing catalog and disappear on disposal.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const tsconfigPath = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/composition.ts', import.meta.url))

const tempDirs: string[] = []
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('dsh-timem-memory real composition', () => {
  it('boots through the Loader, registers the five skills, and removes them on disposal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-timem-memory-'))
    tempDirs.push(dir)
    const configPath = join(dir, 'cordis.yml')
    await writeFile(configPath, [
      '- id: timem-memory',
      "  name: '@deepseek-ai/dsh-timem-memory'",
      '  config:',
      '    url: http://127.0.0.1:1/mcp',
      '',
    ].join('\n'))
    const result = await runLoaderSmoke({
      label: 'timem-memory real composition',
      tempDirPrefix: 'dsh-timem-memory-smoke-',
      binScript: fixture,
      libBinScript: fixture,
      configPath,
      tsconfigPath,
    })
    const output = JSON.parse(result.stdout) as { before: string[], after: string[] }
    expect(output.before).toEqual([
      'timem-coding-memory',
      'timem-general-memory',
      'timem-knowledge',
      'timem-rule-learning',
      'timem-writing-memory',
    ])
    expect(output.after).toEqual([])
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
