export type LoadOperation = 'app-data' | 'initial-load' | 'foreground' | 'calendar-window'
  | 'calendar-full' | 'calendar-participants' | 'building-detail' | 'building-navigation'
  | 'visit-recovery' | 'return-visit-detail'

const pageState = () => ({
  visibility: typeof document === 'undefined' ? 'unknown' : document.visibilityState,
  online: typeof navigator === 'undefined' ? null : navigator.onLine,
})

type LoadDiagnostics = {
  operation: LoadOperation; timeoutMs: number; elapsedMs: number
  started: ReturnType<typeof pageState>; ended: ReturnType<typeof pageState>
}

export class LoadDeadlineError extends Error {
  readonly diagnostics: LoadDiagnostics
  constructor(diagnostics: LoadDiagnostics) {
    super('App data load timed out')
    this.name = 'LoadDeadlineError'
    this.diagnostics = diagnostics
  }
}

// Keep the deadline unchanged; diagnostics contain no URLs, names or record IDs.
export async function withLoadDeadline<T>(work: Promise<T>, timeoutMs = 45_000, operation: LoadOperation = 'app-data'): Promise<T> {
  const startedAt = Date.now()
  const started = pageState()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new LoadDeadlineError({
          operation, timeoutMs, elapsedMs: Date.now() - startedAt, started, ended: pageState(),
        })), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
