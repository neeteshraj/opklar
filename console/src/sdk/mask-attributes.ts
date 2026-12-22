// rrweb masks the text on a page, not text held in attributes: a tooltip or an image's description can name
// someone too. This hides those in an event before it is sent, wherever the page's text is masked.

const HOLDS_TEXT = new Set(['alt', 'title', 'placeholder', 'label', 'value', 'content', 'aria-label', 'aria-description', 'aria-valuetext', 'aria-placeholder', 'aria-roledescription'])

type Attributes = Record<string, unknown>
type Node = { id: number; attributes?: Attributes; childNodes?: Node[] }

/** Changes the event in place. `masked` says whether the text of the element with this rrweb id is masked. */
export function maskAttributes(event: { type: number; data: unknown }, masked: (id: number) => boolean) {
  const hide = (id: number, attributes: Attributes) => {
    const names = Object.keys(attributes).filter((name) => HOLDS_TEXT.has(name) && typeof attributes[name] === 'string')
    if (names.length && masked(id)) for (const name of names) attributes[name] = (attributes[name] as string).replace(/\S/g, '*')
  }
  const walk = (node: Node) => {
    if (node.attributes) hide(node.id, node.attributes)
    node.childNodes?.forEach(walk)
  }
  const data = event.data as { source?: number; node?: Node; adds?: { node: Node }[]; attributes?: { id: number; attributes: Attributes }[] }
  if (event.type === 2 && data.node) walk(data.node)
  if (event.type === 3 && data.source === 0) {
    data.adds?.forEach((add) => walk(add.node))
    data.attributes?.forEach((change) => hide(change.id, change.attributes))
  }
}
