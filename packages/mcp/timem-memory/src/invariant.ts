/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-timem-memory`.
 * @module @deepseek-ai/dsh-timem-memory/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-timem-memory'

/** Cordis companion plugin name. */
export const name = 'timem-memory-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the integration owns no durable state of its own. Its
 * contributions are the bridge tool generation (owned by the mounted
 * `dsh-mcp-client` instance) and the runtime skill registrations on
 * `ctx.skills`, both of which the owning registries verify at registration
 * and dispose with the fiber.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
