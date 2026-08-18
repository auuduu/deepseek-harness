/**
 * Real-composition fixture: boots a `cordis.yml` through the Cordis Loader
 * with the real skill registry and the real MCP bridge (pointed at a closed
 * local port, so the bridge activates with no tools). Prints the skill catalog
 * before and after disposing the whole composition, proving registration and
 * disposal of the runtime skill contributions through real machinery.
 */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import SkillRegistry from '@deepseek-ai/dsh-skill'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('missing cordis.yml path argument')

const root = new Context()
root.baseUrl = 'file:///'
// External seam stubs: the TiMEM credential store and API stay out of the
// keyless composition; the tool runtime is stubbed because the bridge never
// discovers tools against the closed port.
root.provide('credentials', {
  resolve: async (ref: string) => (ref === 'TiMEM_API_KEY' ? { value: 'sk-test', source: 'test' } : undefined),
})
root.provide('tools', {})
await root.plugin(SkillRegistry)
// Keep a direct handle on the registry: after disposal the `ctx.skills`
// property no longer resolves, but the instance still answers snapshot().
const registry = root.get('skills') as SkillRegistry
await root.plugin(Loader)
root.loader.builtins.include = Include
await root.loader.create({
  id: 'include',
  group: true,
  name: 'cordis:include',
  config: { path: configPath, initial: [] },
})
await root.loader.await()
const before = (await root.skills.snapshot({})).skills.map((skill) => skill.name).sort()
await root.fiber.dispose()
const after = (await registry.snapshot({})).skills.map((skill) => skill.name).sort()
console.log(JSON.stringify({ before, after }))
