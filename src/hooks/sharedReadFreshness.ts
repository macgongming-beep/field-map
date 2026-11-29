export function sharedReadFreshnessEnabled(
  flag = import.meta.env.VITE_SHARED_READ_FRESHNESS_ENABLED,
  demo = import.meta.env.VITE_DEMO_MODE,
) {
  return (flag ?? demo) === 'true'
}
