// Logos of the languages, platforms and tools a source guide covers, from devicon (MIT) and Simple Icons (CC0).
// The names are their owners' trademarks, shown only to say what each guide is for.
const files = import.meta.glob<string>('../assets/logos/*.svg', { eager: true, query: '?url', import: 'default' })

/** The logo for a source id (or from-<tool> for where someone is coming from), if there is one. */
export const logoOf = (id: string) => files[`../assets/logos/${id}.svg`]
