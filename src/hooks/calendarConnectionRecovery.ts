import type { RealtimeChannel } from '@supabase/supabase-js'

export function calendarInitialRecoveryEnabled() {
  return (import.meta.env.VITE_CALENDAR_INITIAL_RECOVERY_ENABLED ?? import.meta.env.VITE_DEMO_MODE) === 'true'
}

// Channel join is earlier than PostgreSQL subscription readiness. Recover only
// after changes can be received, including the first connection's read gap.
export function subscribeCalendarConnection(channel: RealtimeChannel, recover: () => void) {
  let active = true
  let ready = false
  channel.on('system', {}, (payload: { extension?: string; status?: string }) => {
    if (!active || payload.extension !== 'postgres_changes') return
    if (payload.status !== 'ok') { ready = false; return }
    if (ready) return
    ready = true
    recover()
  }).subscribe(status => {
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') ready = false
  })
  return () => { active = false }
}
