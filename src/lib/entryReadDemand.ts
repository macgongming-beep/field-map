import type { StoreRoute } from './settingsReadDemand'
import { sharedReadFreshnessEnabled } from '../hooks/sharedReadFreshness'
import { sharedReadFailureGuardEnabled } from '../hooks/sharedReadFailureGuard'

export type EntryReadPlan = 'calendar' | 'service'

export function entryReadDemandEnabled() {
  return import.meta.env.VITE_ENTRY_READ_DEMAND_ENABLED === 'true'
    && sharedReadFreshnessEnabled() && sharedReadFailureGuardEnabled()
}

export function entryReadPlan(route: StoreRoute | undefined, scopedService: boolean): EntryReadPlan | null {
  if (!entryReadDemandEnabled() || !route || route.search) return null
  // Desktop calendar displays assignment details immediately, unlike the mobile month view.
  if (route.pathname === '/calendar' && route.desktop === false) return 'calendar'
  if (route.pathname === '/territory' && scopedService) return 'service'
  return null
}
