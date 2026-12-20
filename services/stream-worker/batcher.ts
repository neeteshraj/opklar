/**
 * Collects items from concurrent callers and flushes at `maxItems` or `maxWaitMs`, whichever is first.
 * add() settles with the flush that contains its items, so callers commit offsets only after the write.
 */
export function createBatcher<T>(flush: (items: T[]) => Promise<void>, maxItems: number, maxWaitMs: number) {
  let items: T[] = []
  let done = Promise.withResolvers<void>()
  let timer: NodeJS.Timeout | undefined

  function fire() {
    clearTimeout(timer)
    timer = undefined
    const [batch, settled] = [items, done]
    items = []
    done = Promise.withResolvers<void>()
    flush(batch).then(settled.resolve, settled.reject)
  }

  return {
    add(more: T[]): Promise<void> {
      if (more.length === 0) return Promise.resolve()
      if (items.length > 0 && items.length + more.length > maxItems) fire()
      items.push(...more)
      const { promise } = done
      if (items.length >= maxItems) fire()
      else timer ??= setTimeout(fire, maxWaitMs)
      return promise
    },
  }
}
