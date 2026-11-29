import { withLoadDeadline } from '../lib/loadDeadline'
import { SupersededReadError } from './supersededRead'

/** Retry reads only, never the write that already succeeded. */
export async function retryVisitRecovery(read: () => Promise<void>, isCurrent: () => boolean) {
  let expired = false
  const work = async () => {
    for (let attempt = 0; ; attempt++) {
      if (expired || !isCurrent()) throw new SupersededReadError('Visit recovery disposed')
      try {
        await read()
        return
      } catch (error) {
        if (!(error instanceof SupersededReadError)) throw error
        if (attempt >= 2) throw new Error('Visit recovery interrupted repeatedly', { cause: error })
      }
    }
  }
  try { await withLoadDeadline(work(), 45_000, 'visit-recovery') }
  finally { expired = true }
}
