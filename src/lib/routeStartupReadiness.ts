export function routeStartupReadyEnabled(): boolean {
  return (import.meta.env.VITE_ROUTE_STARTUP_READY_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
}
