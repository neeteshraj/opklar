// Who a page's recording is about: the signed-in person, and an anonymous id for the browser. The anonymous id
// belongs to one person at most: Opklar links it to whoever signs in, so when they leave, a new one begins.
const DEVICE = 'opklar.anonymous_id'
const USER = 'opklar.replay.user'
const TAB = 'opklar.replay.anonymous'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * Takes over what a page kept when Opklar was called Oriel. Moved, not copied: a former id left behind would come back
 * after its person signed out. One that is there was written last, by a page still running the former script.
 */
export function takeOver(store: Store, key: string) {
  const former = key.replace('opklar', 'oriel')
  const value = store.getItem(former)
  if (value === null) return
  store.setItem(key, value)
  store.removeItem(former)
}

/** What a page calls us by: window.opklar, and window.oriel as before the rename. */
export function expose(parts: object) {
  const w = window as unknown as { opklar?: object; oriel?: object }
  w.opklar = w.oriel = Object.assign(w.opklar ?? w.oriel ?? {}, parts)
}

/** `tab` is sessionStorage, `device` localStorage. */
export function identity(tab: Store, device: Store, random: () => string) {
  takeOver(tab, USER)
  takeOver(tab, TAB)
  takeOver(device, DEVICE)
  // Kept for the tab's session, so pages after the sign-in still name the person.
  let user = tab.getItem(USER) ?? ''
  // Their own anonymous id with them: another tab may have signed out, and begun a new one, since.
  let anonymous = (user && tab.getItem(TAB)) || device.getItem(DEVICE) || random()
  if (!device.getItem(DEVICE)) device.setItem(DEVICE, anonymous)
  /** Whether this page has said who it is about; until then the person is remembered from the page before. */
  let told = !user
  return {
    get user() {
      return user
    },
    get anonymous() {
      return anonymous
    },
    /**
     * Names the person ('' once signed out). When someone else was signed in, or nobody is any more, `leaving` is
     * called while the ids are still the old ones, with whether this page had said it was about them.
     * Returns whether the person changed that way: signing in from nobody is not a change of person.
     */
    identify(id: string | null | undefined, leaving: (told: boolean) => void = () => {}) {
      const next = String(id ?? '').slice(0, 200)
      const left = user !== '' && next !== user
      if (left) {
        leaving(told)
        const latest = device.getItem(DEVICE)
        // Another tab may have begun the next one already.
        anonymous = latest && latest !== anonymous ? latest : random()
        device.setItem(DEVICE, anonymous)
      }
      told = true
      user = next
      tab.setItem(USER, user)
      tab.setItem(TAB, anonymous)
      return left
    },
  }
}
