import { useCallback, useEffect, useMemo, useState } from 'react'

/** Revalidate each map entry without destroying the session that owns its data. */
export function usePersonalMapRead(key: string | undefined, enabled: boolean, snapshotReady: boolean, read: () => Promise<void>, verifiedByInitialSnapshot = false) {
  const [attempt, setAttempt] = useState(0)
  // Back navigation can reuse the same history key; leaving and re-entering is
  // still a new verification, never the old successful entry's permission.
  const entry = useMemo(() => ({ key, enabled, attempt }), [key, enabled, attempt])
  const [result, setResult] = useState<{ entry: typeof entry; error: boolean } | null>(null)
  useEffect(() => {
    if (!key || !enabled || !snapshotReady || verifiedByInitialSnapshot) return
    let active = true
    void read().then(
      () => { if (active) setResult({ entry, error: false }) },
      () => { if (active) setResult({ entry, error: true }) },
    )
    return () => { active = false }
  }, [key, enabled, snapshotReady, read, entry, verifiedByInitialSnapshot])
  const current = enabled && result?.entry === entry
  return {
    ready: !key || (enabled && snapshotReady && verifiedByInitialSnapshot) || Boolean(current && !result?.error),
    error: Boolean(key && current && result?.error),
    retry: useCallback(() => setAttempt(value => value + 1), []),
  }
}
