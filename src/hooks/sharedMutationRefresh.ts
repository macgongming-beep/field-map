import { withLoadDeadline } from '../lib/loadDeadline'
import { SupersededReadError } from './supersededRead'

/** Coalesce post-write reads, never the writes. Every caller waits for its batch. */
export function createSharedMutationRefresh() {
  const pending = new Map<string, { dirty: boolean; promise: Promise<void> }>()
  return (key: string, read: () => Promise<void>, isCurrent: () => boolean, invalidate: () => void) => {
    if (!isCurrent()) return Promise.reject(new SupersededReadError('Mutation read disposed'))
    invalidate()
    const previous = pending.get(key)
    if (previous) {
      previous.dirty = true
      return previous.promise
    }
    const batch = { dirty: true, promise: Promise.resolve() }
    let expired = false
    const close = () => {
      expired = true
      if (pending.get(key) === batch) pending.delete(key)
    }
    const work = async () => {
      let interruptions = 0
      try {
        while (true) {
          if (expired || !isCurrent()) throw new SupersededReadError('Mutation read disposed')
          batch.dirty = false
          try {
            await read()
          } catch (error) {
            if (expired || !isCurrent()) throw new SupersededReadError('Mutation read disposed')
            if (!(error instanceof SupersededReadError)) throw error
            if (!batch.dirty && ++interruptions >= 3) {
              throw new Error('Mutation read interrupted repeatedly', { cause: error })
            }
            continue
          }
          if (expired || !isCurrent()) throw new SupersededReadError('Mutation read disposed')
          if (!batch.dirty) return
        }
      } finally {
        // Stop accepting callers before the async deadline wrapper settles.
        close()
      }
    }
    batch.promise = withLoadDeadline(Promise.resolve().then(work), 45_000).finally(close)
    pending.set(key, batch)
    return batch.promise
  }
}
