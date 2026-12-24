// Opklar was called Oriel up to version 0.6. What others wrote down under that name goes on working: settings, the
// session cookie, headers, the browser scripts' addresses. Where that takes code, it asks formerly().

/** The name something had when Opklar was called Oriel. */
export const formerly = (name: string) => name.replace('OPKLAR', 'ORIEL').replace('Opklar', 'Oriel').replace('opklar', 'oriel')

/** A setting, by its name or its former one. */
export const setting = (name: `OPKLAR_${string}`) => process.env[name] ?? process.env[formerly(name)]

/** The ClickHouse database a URL names, as the client reads it: "oriel" where Opklar was installed under that name. */
export function databaseOf(url: string) {
  const name = new URL(url).pathname.slice(1)
  // Not a default one: an installation from then would start again from nothing in it.
  if (!name) throw new Error('CLICKHOUSE_URL must name the database, as in http://user:password@clickhouse:8123/opklar (/oriel where it was installed under that name)')
  // deploy/docker-compose.yml calls it after the setting that holds the self key: by both, it would be a new and empty one.
  if (name === 'opklaroriel') throw new Error('OPKLAR_SELF_KEY and ORIEL_SELF_KEY are both set in .env: keep only the one this installation began with')
  return name
}

/** The name an installation is known by to what was set up around it: its database still is "oriel" where it was installed as that. */
export const installedAs = (url: string) => (databaseOf(url) === 'oriel' ? 'oriel' : 'opklar')
