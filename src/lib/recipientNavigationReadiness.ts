import { routeStartupReadyEnabled } from './routeStartupReadiness'

export function recipientNavigationReadyEnabled(): boolean {
  return routeStartupReadyEnabled()
    && (import.meta.env.VITE_RECIPIENT_NAVIGATION_READY_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
}

export function recipientSettingsReadyEnabled(): boolean {
  return recipientNavigationReadyEnabled()
    && import.meta.env.VITE_RECIPIENT_SETTINGS_READY_ENABLED === 'true'
}
