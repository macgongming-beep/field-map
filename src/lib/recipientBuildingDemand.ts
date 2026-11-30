import { recipientCardScopeEnabled } from './recipientCardScope'
import { scopedVisitHistoryEnabled } from '../hooks/scopedVisitHistory'
import { isPersonalSettingsRoute } from '../utils/personalSettingsRoute'

export type RecipientBuildingRequest = { scope: string; entry: string }

export function recipientBuildingDemandEnabled(role: string, recipient: boolean) {
  return import.meta.env.VITE_RECIPIENT_BUILDING_DEMAND_ENABLED === 'true'
    && recipientCardScopeEnabled(role, recipient) && scopedVisitHistoryEnabled(role, recipient)
}

export function recipientBuildingScope(path: string, search: string, _desktop: boolean): string {
  if (!search && (['/', '/home'].includes(path) || isPersonalSettingsRoute(path, search)
    || ['/calendar', '/territory'].includes(path))) return 'none'
  if (path !== '/map') return 'full'
  const params = new URLSearchParams(search)
  const valid = (key: string) => params.getAll(key).length === 1 && /^\d+$/.test(params.get(key)!)
    && Number.isSafeInteger(Number(params.get(key))) && Number(params.get(key)) > 0
  const keys = [...params.keys()]
  if (valid('assignmentMap') && keys.every(key => ['assignmentMap', 'assignmentCard'].includes(key))
    && (!params.has('assignmentCard') || valid('assignmentCard'))) {
    return `event:${Number(params.get('assignmentMap'))}:${params.has('assignmentCard') ? Number(params.get('assignmentCard')) : ''}`
  }
  if (keys.length === 1 && valid('cardId')) return `card:${Number(params.get('cardId'))}`
  return 'full'
}
