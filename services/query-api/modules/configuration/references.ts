// A project's setup refers to its own parts by id: a route to its schedule, an SLO or a status page to uptime
// checks. In a file they are names, so the file reads well and works in another project. Pure, so tested apart.

/** For the file: `idKey` (an id) becomes `nameKey` (the name it has), or null when it points nowhere. */
export function idsToNames<T extends object>(item: T, idKey: string, nameKey: string, names: Map<string, string>) {
  const { [idKey]: id, ...rest } = item as Record<string, unknown>
  return { ...rest, [nameKey]: typeof id === 'string' ? (names.get(id) ?? null) : null }
}

/**
 * From the file: names stand in id fields as short marks ("@3", the names' ids being at most 64 characters),
 * until import has made what they name and knows its id.
 */
export class Refs {
  readonly names: string[] = []
  mark(name: string) {
    const i = this.names.indexOf(name)
    return `@${i >= 0 ? i : this.names.push(name) - 1}`
  }
  nameOf(value: string | null | undefined) {
    const m = value ? /^@(\d+)$/.exec(value) : null
    return m ? (this.names[Number(m[1])] ?? null) : null
  }
  /** `nameKey` becomes `idKey`, holding a mark; anything that is not an object is left for the schema to refuse. */
  swap(item: unknown, nameKey: string, idKey: string) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item
    const { [nameKey]: name, ...rest } = item as Record<string, unknown>
    return { ...rest, ...(typeof name === 'string' ? { [idKey]: this.mark(name) } : name === null ? { [idKey]: null } : {}) }
  }
  /** Marked values whose names are neither in the file nor in the project. */
  unknown(values: (string | null | undefined)[], known: Set<string>) {
    return values.map((v) => this.nameOf(v)).filter((n): n is string => n !== null && !known.has(n))
  }
  /** A marked value as the id its name now has. */
  resolve(value: string | null | undefined, ids: Map<string, string>) {
    const name = this.nameOf(value)
    return name === null ? (value ?? null) : (ids.get(name) ?? null)
  }
}
