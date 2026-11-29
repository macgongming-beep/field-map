export function sharedReadFailureGuardEnabled(
  flag = import.meta.env.VITE_SHARED_READ_FAILURE_GUARD_ENABLED,
  demo = import.meta.env.VITE_DEMO_MODE,
) {
  return (flag ?? demo) === 'true'
}
