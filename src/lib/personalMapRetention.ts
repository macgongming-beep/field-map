export function personalMapRetentionEnabled(
  flag = import.meta.env.VITE_PERSONAL_MAP_RETENTION_ENABLED,
  demo = import.meta.env.VITE_DEMO_MODE,
): boolean {
  return (flag ?? demo) === 'true'
}

// Unknown or mixed targets still use the full store. URL IDs never grant scope.
export function personalMapTarget(path: string, search: string): 'card' | 'informal' | null {
  if (path !== '/map') return null
  const params = new URLSearchParams(search)
  const entries = [...params.entries()]
  if (entries.length !== 1) return null
  const [key, value] = entries[0]
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) return null
  return key === 'cardId' ? 'card' : key === 'informalId' ? 'informal' : null
}
