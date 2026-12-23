/** Shows a tab, and brings it whole into its row where the row is longer than the screen. */
export const pressTab = (i: number, set: (i: number) => void) => (e: React.MouseEvent<HTMLElement>) => {
  set(i)
  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' })
}

/** Closes a menu when the keyboard goes on to something else. Its own button closes it by itself. */
export const closeBehind = (e: React.FocusEvent<HTMLElement>) => {
  const box = e.currentTarget, to = e.relatedTarget
  if (to && !box.contains(to) && !to.hasAttribute('popovertarget') && box.matches(':popover-open')) box.hidePopover()
}

/** Arrow keys, Home and End move through a row or a list of tabs, and focus goes along. */
export const moveTab = (at: number, set: (i: number) => void) => (e: React.KeyboardEvent<HTMLElement>) => {
  const tabs = e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')
  const to: Record<string, number> = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }
  if (!(e.key in to)) return
  e.preventDefault()
  const next = (to[e.key]! + tabs.length) % tabs.length
  set(next)
  tabs[next]?.focus()
}
