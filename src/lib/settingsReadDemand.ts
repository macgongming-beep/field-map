import { isPersonalSettingsRoute } from '../utils/personalSettingsRoute'

export type StoreRoute = { pathname: string; search: string; desktop?: boolean }

export function settingsReadDemandEnabled() {
  return import.meta.env.VITE_SETTINGS_READ_DEMAND_ENABLED === 'true'
}

export function settingsOnlyRead(route?: StoreRoute) {
  return settingsReadDemandEnabled() && route !== undefined
    && isPersonalSettingsRoute(route.pathname, route.search)
}
