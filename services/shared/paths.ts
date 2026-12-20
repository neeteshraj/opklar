import { fileURLToPath } from 'node:url'

/**
 * A path from the repository root (contracts/, console/dist). Services run compiled, from
 * dist/services/<service>/, so the root is three levels above this file's compiled copy.
 */
export const fromRoot = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url))
