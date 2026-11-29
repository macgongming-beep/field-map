import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

assert.equal(process.env.PLAYWRIGHT_ALLOW_WRITES, 'true', 'Explicit demo write opt-in required')
const env = parseEnv(readFileSync(process.env.DEMO_ENV_FILE, 'utf8'))
const origin = 'https://itjlykpjmlcvanqpmkmc.supabase.co'
assert.equal(env.VITE_SUPABASE_URL, origin, 'Demo database only')
const base = new URL(process.env.REHEARSAL_URL ?? 'http://127.0.0.1:5194')
assert.equal(base.origin, 'http://127.0.0.1:5194', 'Local rehearsal only')
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const unwrap = ({ data, error }) => { assert.equal(error, null, error?.message); return data }
const anonymous = createClient(origin, env.VITE_SUPABASE_ANON_KEY, { auth })
const actor = unwrap(await anonymous.rpc('auth_login', { p_login_id: env.TEST_LOGIN_ID, p_pin: env.TEST_LOGIN_PIN,
  p_device_label: 'shared-read-rehearsal', p_user_agent: 'controlled demo verification' }))[0]
assert.ok(actor.token && ['admin', 'developer'].includes(actor.role))
const db = createClient(origin, env.VITE_SUPABASE_ANON_KEY, { auth, global: { headers: { 'x-session-token': actor.token } } })
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE)
const browser = await chromium.launch()
const tag = `shared-read-${randomUUID()}`
const fixtures = { cards: [], buildings: [], assets: [], sessions: [], event: null }
const result = { target: origin, browser: 'Chromium', requestDelayMs: 250, heldResponseMinimumMs: 2000, cases: [], cleaned: false }
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } })
const page = await context.newPage()
const reads = [], writes = [], pageErrors = []
let hold = null
let failedReadTable = null
page.on('pageerror', error => pageErrors.push(error.message))
await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url())
  if (url.origin === base.origin) return route.continue()
  assert.equal(url.origin, origin, 'Non-demo traffic is forbidden')
  const table = url.pathname.split('/').at(-1)
  // The lifecycle test needs initial loading, not maintenance writes to unrelated demo sessions.
  if (table === 'auto_close_stale_sessions') return route.fulfill({ json: null })
  if (request.method() === 'GET') {
    reads.push(table)
    if (table === failedReadTable) {
      await new Promise(resolve => setTimeout(resolve, 250))
      return route.fulfill({ status: 503, json: { code: 'DEMO_READ_FAILURE', message: 'Controlled read failure' } })
    }
    const pending = hold?.table === table ? hold : null
    if (pending) hold = null
    const response = await route.fetch()
    if (pending) {
      pending.captured()
      await pending.releasePromise
      await new Promise(resolve => setTimeout(resolve, 2000))
    } else await new Promise(resolve => setTimeout(resolve, 250))
    return route.fulfill({ response })
  }
  writes.push(table)
  return route.continue()
})
await page.addInitScript(actor => {
  localStorage.setItem('auth_token', actor.token)
  localStorage.setItem('currentVisitor', actor.name)
  sessionStorage.setItem('freshness_actor', JSON.stringify(actor))
}, actor)
const read = slices => page.evaluate(slices => window.freshnessStore.refetchSlices(slices), slices)
const holdNext = async (table, start) => {
  let captured, release
  const capturedPromise = new Promise(resolve => { captured = resolve })
  const releasePromise = new Promise(resolve => { release = resolve })
  hold = { table, captured, releasePromise }
  await start()
  let timeout
  try {
    await Promise.race([capturedPromise, new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Old read was not captured')), 15000) })])
  } finally { clearTimeout(timeout) }
  return release
}
const beginOld = async (table, slices) => {
  const release = await holdNext(table, () => page.evaluate(slices => {
    window.oldRead = window.freshnessStore.refetchSlices(slices, { triggeredBy: 'foreground' })
      .then(() => 'applied', error => error.name)
  }, slices))
  return async () => { release(); assert.equal(await page.evaluate(() => window.oldRead), 'SupersededReadError') }
}
const users = unwrap(await db.from('app_users').select('name,role').eq('role', 'user').limit(1))
assert.equal(users.length, 1)
const other = users[0].name
const create = async (table, row) => unwrap(await db.from(table).insert(row).select('id').single()).id
try {
  for (let i = 0; i < 3; i++) fixtures.cards.push(await create('cards', { name: `${tag}-${i}`, area: 'audit', region: 'audit', type: '전체', status: '미배정' }))
  for (const cardId of fixtures.cards) fixtures.buildings.push(await create('buildings', {
    card_id: cardId, name: tag, address: 'Disposable demo fixture', type: '주택', lat: 37, lng: 127, is_restaurant: true,
  }))
  for (let i = 0; i < 3; i++) fixtures.assets.push(await create('informal_assets', { name: `${tag}-${i}`, image_url: '', image_path: '', uploaded_by: actor.name }))
  fixtures.event = await create('calendar_events', { event_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }),
    time: '10:00', title: tag, leader_name: actor.name, has_meeting: false, allow_applications: true })
  for (const user of [actor.name, other]) {
    const event = unwrap(await db.from('calendar_events').select('assignment_revision').eq('id', fixtures.event).single())
    const managed = unwrap(await db.rpc('manage_event_participant_versioned_tx', { p_token: actor.token, p_event_id: fixtures.event,
      p_expected_revision: event.assignment_revision, p_action: 'add', p_user_name: user, p_role: '신청' }))
    assert.equal(managed.ok, true)
  }
  fixtures.sessions.push(await create('service_sessions', { user_name: actor.name, role: 'admin', calendar_event_id: fixtures.event,
    status: 'active', started_at: new Date().toISOString(), service_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }), time_slot: '오전', source: 'manual' }))
  unwrap(await db.from('card_assignments').insert([actor.name, other].map(user_name => ({ card_id: fixtures.cards[0], user_name }))))
  for (const [table, key, ids] of [['event_restaurant_assignments', 'building_id', fixtures.buildings], ['event_informal_assignments', 'asset_id', fixtures.assets]]) {
    for (const [i, user] of [actor.name, other].entries()) {
      const event = unwrap(await db.from('calendar_events').select('assignment_revision').eq('id', fixtures.event).single())
      const assigned = unwrap(await db.rpc('mutate_personal_assignment_versioned_tx', { p_token: actor.token, p_event_id: fixtures.event,
        p_expected_revision: event.assignment_revision, p_kind: key === 'building_id' ? 'restaurant' : 'informal', p_action: 'add',
        p_user_name: user, p_target_id: ids[i], p_unit_id: null, p_assignment_id: null }))
      assert.equal(assigned.ok, true, table)
    }
  }
  await page.goto(`${base.origin}/scripts/rehearsal/sharedReadFreshness.html`)
  await page.waitForFunction(() => window.freshnessStore)
  await read(['calendar', 'cards', 'resources', 'serviceSessions'])
  {
    const release = await beginOld('service_sessions', ['visits'])
    await page.evaluate(id => window.freshnessStore.endServiceSession(id), fixtures.sessions[0])
    await release()
    assert.equal(await page.evaluate(id => window.freshnessStore.serviceSessions.find(s => s.id === id)?.status, fixtures.sessions[0]), 'ended')
    assert.equal(unwrap(await db.from('service_sessions').select('status').eq('id', fixtures.sessions[0]).single()).status, 'ended')
    result.cases.push('session-ended-not-resurrected')
  }
  {
    const release = await beginOld('cards', ['cards'])
    await page.evaluate(({ id, user }) => window.freshnessStore.toggleUserOnCard(id, user), { id: fixtures.cards[0], user: actor.name })
    await release()
    assert.deepEqual(await page.evaluate(id => window.freshnessStore.cards.find(c => c.id === id).assignedUsers, fixtures.cards[0]), [other])
    result.cases.push('card-unassignment-other-person-preserved')
  }
  for (const kind of ['restaurant', 'informal']) {
    const table = `event_${kind}_assignments`
    const property = kind === 'restaurant' ? 'eventRestaurantAssignments' : 'eventInformalAssignments'
    for (const action of ['change', 'cancel']) {
      await read(['calendar', 'resources'])
      const initial = unwrap(await db.from(table).select('*').eq('event_id', fixtures.event))
      const target = initial.find(a => a.user_name === actor.name)
      const untouched = initial.filter(a => a.user_name === other)
      assert.ok(target)
      const release = await beginOld(table, ['resources'])
      await page.evaluate(async ({ kind, id }) => {
        if (kind === 'restaurant') await window.freshnessStore.removeRestaurantAssignment(id)
        else await window.freshnessStore.removeInformalAssignment(id)
      }, { kind, id: target.id })
      if (action === 'change') {
        const revision = unwrap(await db.from('calendar_events').select('assignment_revision').eq('id', fixtures.event).single()).assignment_revision
        await page.waitForFunction(({ event, revision }) => String(window.freshnessStore.calendarEvents.find(e => e.id === event)?.assignmentRevision) === String(revision), { event: fixtures.event, revision })
        const saved = await page.evaluate(({ kind, input }) => kind === 'restaurant'
          ? window.freshnessStore.assignRestaurantToUser(input) : window.freshnessStore.assignInformalToUser(input),
        { kind, input: { eventId: fixtures.event, userName: actor.name, buildingId: fixtures.buildings[2], assetId: fixtures.assets[2], assignedBy: actor.name } })
        assert.equal(saved, true, `${kind} replacement saved`)
      }
      await release()
      const current = unwrap(await db.from(table).select('*').eq('event_id', fixtures.event))
      assert.deepEqual(current.filter(a => a.user_name === other), untouched)
      assert.equal(current.filter(a => a.user_name === actor.name).length, action === 'change' ? 1 : 0)
      const ids = await page.evaluate(({ property, event }) => window.freshnessStore[property].filter(a => a.eventId === event).map(a => a.id).sort((a, b) => a - b), { property, event: fixtures.event })
      assert.deepEqual(ids, current.map(a => a.id).sort((a, b) => a - b))
      result.cases.push(`${kind}-${action}-other-person-preserved`)
    }
  }
  // Shared team assignments use the existing versioned calendar path, not resources.
  // The server deliberately rejects converting personal informal assignments to teams.
  const remainingInformal = unwrap(await db.from('event_informal_assignments').select('id').eq('event_id', fixtures.event))
  for (const row of remainingInformal) await page.evaluate(id => window.freshnessStore.removeInformalAssignment(id), row.id)
  await read(['calendar'])
  const teams = [actor.name, other].map((userName, i) => ({ userName, teamKey: `team-${i}`, cardIds: [fixtures.cards[i]], cardScope: '전체', informalAssetIds: [] }))
  const assignTeams = assignments => page.evaluate(async ({ event, assignments }) => {
    const store = window.freshnessStore, current = store.calendarEvents.find(e => e.id === event)
    try {
      await store.assignCardsToEventParticipantsBulk(event, assignments, { status: 'shared', expectedRevision: current.assignmentRevision, expectedSharedAt: current.assignmentSharedAt })
    } catch (error) { throw new Error(`${error.code ?? ''}: ${error.message ?? 'Team assignment failed'}`) }
  }, { event: fixtures.event, assignments })
  await assignTeams(teams)
  const beforeOther = unwrap(await db.from('event_card_assignment_cards').select('user_name,card_id').eq('event_id', fixtures.event).eq('user_name', other))
  {
    const release = await beginOld('calendar_events', ['calendar'])
    await assignTeams([{ ...teams[0], cardIds: [fixtures.cards[2]] }, teams[1]])
    await release()
    assert.deepEqual(unwrap(await db.from('event_card_assignment_cards').select('user_name,card_id').eq('event_id', fixtures.event).eq('user_name', other)), beforeOther)
    const cards = await page.evaluate(({ event, user }) => window.freshnessStore.calendarEvents.find(e => e.id === event).cardAssignments.find(a => a.userName === user)?.assignedCardIds, { event: fixtures.event, user: actor.name })
    assert.deepEqual(cards, [fixtures.cards[2]])
    result.cases.push('shared-team-change-other-team-preserved')
  }
  {
    const release = await beginOld('calendar_events', ['calendar'])
    await page.evaluate(({ event, user }) => window.freshnessStore.removeParticipantFromEvent(event, user), { event: fixtures.event, user: actor.name })
    await release()
    assert.deepEqual(unwrap(await db.from('event_card_assignment_cards').select('user_name,card_id').eq('event_id', fixtures.event).eq('user_name', other)), beforeOther)
    assert.equal(unwrap(await db.from('event_card_assignment_cards').select('id').eq('event_id', fixtures.event).eq('user_name', actor.name)).length, 0)
    const snapshot = await page.evaluate(event => window.freshnessStore.calendarEvents.find(e => e.id === event), fixtures.event)
    assert.ok(!snapshot.applicants.includes(actor.name))
    assert.ok(!snapshot.cardAssignments.some(a => a.userName === actor.name))
    assert.ok(snapshot.applicants.includes(other))
    result.cases.push('shared-team-cancel-other-team-preserved')
  }
  {
    const release = await holdNext('cards', () => page.evaluate(({ card, leader }) => {
      window.bulkFinished = 0
      window.firstSave = window.freshnessStore.setCardLeaders(card, [leader], { silentSuccess: true })
        .then(() => { window.bulkFinished++; return 'saved' }, e => e.name)
    }, { card: fixtures.cards[0], leader: actor.name }))
    await page.evaluate(({ card, leader }) => {
      window.secondSave = window.freshnessStore.setCardLeaders(card, [leader], { silentSuccess: true })
        .then(() => { window.bulkFinished++; return 'saved' }, e => e.name)
    }, { card: fixtures.cards[1], leader: actor.name })
    for (let i = 0; ; i++) {
      const rows = unwrap(await db.from('card_leader_assignments').select('card_id').in('card_id', fixtures.cards.slice(0, 2)).eq('user_name', actor.name))
      if (rows.length === 2) break
      assert.ok(i < 30, 'Bulk writes did not commit')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(await page.evaluate(() => window.bulkFinished), 0)
    release()
    assert.deepEqual(await page.evaluate(() => Promise.all([window.firstSave, window.secondSave])), ['saved', 'saved'])
    assert.equal(await page.evaluate(() => window.bulkFinished), 2)
    result.cases.push('bulk-card-writes-both-complete-after-latest-read')
  }
  {
    const name = `${tag}-place`
    const release = await holdNext('informal_assets', () => page.evaluate(({ name, actor }) => {
      window.placeSave = window.freshnessStore.createInformalPlace({ name, createdBy: actor, lat: 37, lng: 127 })
        .then(ok => ok, e => e.name)
    }, { name, actor: actor.name }))
    const created = unwrap(await db.from('informal_assets').select('id').eq('name', name).single())
    fixtures.assets.push(created.id)
    unwrap(await db.from('buildings').delete().eq('id', fixtures.buildings[2]).eq('name', tag))
    await page.evaluate(id => window.freshnessStore.applyPlaceDeletionSignal({ id: 1, targetType: 'building', buildingId: id,
      unitId: null, unitIds: [], returnVisitIds: [] }), fixtures.buildings[2])
    release()
    assert.equal(await page.evaluate(() => window.placeSave), true)
    assert.equal(await page.evaluate(id => window.freshnessStore.informalAssets.some(a => a.id === id), created.id), true)
    assert.equal(unwrap(await db.from('informal_assets').select('id').eq('name', name)).length, 1)
    result.cases.push('informal-create-completes-after-unrelated-delete')
  }
  if (process.env.READ_FAILURE_REHEARSAL === 'true') {
    const snapshot = () => page.evaluate(() => {
      const s = window.freshnessStore
      return [s.informalAssets, s.eventInformalAssignments, s.eventRestaurantAssignments, s.informalGroups]
    })
    await read(['resources'])
    for (const table of ['informal_assets', 'event_informal_assignments', 'event_restaurant_assignments', 'informal_groups']) {
      const before = await snapshot()
      failedReadTable = table
      assert.equal(await page.evaluate(() => window.freshnessStore.refetchSlices(['resources']).then(() => 'unexpected-success', e => e.message)), 'Resource data load failed')
      assert.deepEqual(await snapshot(), before)
      failedReadTable = null
      await read(['resources'])
      result.cases.push(`failed-${table}-preserves-snapshot-and-retries`)
    }
    const name = `${tag}-failed-read`, before = await snapshot()
    failedReadTable = 'event_restaurant_assignments'
    const saveResult = await page.evaluate(({ name, actor }) => window.freshnessStore
      .createInformalPlace({ name, createdBy: actor, lat: 37, lng: 127 }).then(() => 'unexpected-success', e => e.message), { name, actor: actor.name })
    const createdRows = unwrap(await db.from('informal_assets').select('id').eq('name', name))
    fixtures.assets.push(...createdRows.map(row => row.id))
    assert.equal(saveResult, 'Resource data load failed')
    assert.equal(createdRows.length, 1)
    assert.deepEqual(await snapshot(), before)
    failedReadTable = null
    await read(['resources'])
    assert.equal(await page.evaluate(id => window.freshnessStore.informalAssets.some(a => a.id === id), createdRows[0].id), true)
    assert.equal(unwrap(await db.from('informal_assets').select('id').eq('name', name)).length, 1)
    result.cases.push('committed-place-read-failure-preserves-data-and-retry-does-not-insert')
    await read(['visits'])
    const sessionsBefore = await page.evaluate(() => window.freshnessStore.serviceSessions)
    failedReadTable = 'service_sessions'
    assert.equal(await page.evaluate(() => window.freshnessStore.refetchSlices(['visits']).then(() => 'unexpected-success', e => e.message)), 'Service session data load failed')
    assert.deepEqual(await page.evaluate(() => window.freshnessStore.serviceSessions), sessionsBefore)
    failedReadTable = null
    result.cases.push('failed-full-sessions-preserves-statistics-snapshot')
  }
  {
    const release = await holdNext('event_restaurant_assignments', () => page.goto(`${base.origin}/scripts/rehearsal/sharedReadFreshness.html?auto=1`))
    await page.evaluate(() => { localStorage.removeItem('auth_token'); window.disposeFreshness() })
    const counts = [reads.length, writes.length]
    release()
    await new Promise(resolve => setTimeout(resolve, 3500))
    assert.deepEqual([reads.length, writes.length], counts, 'Logged-out store issued additional requests')
    result.cases.push('initial-load-disposal-no-post-logout-requests')
  }
  assert.deepEqual(pageErrors, [])
  result.getRequests = reads.length; result.postOrWriteRequests = writes.length
} finally {
  await browser.close()
  // Delete only records created above; never reset the shared demo database.
  if (fixtures.event) {
    unwrap(await db.from('service_logs').delete().eq('event_id', fixtures.event))
    unwrap(await db.from('service_sessions').delete().eq('calendar_event_id', fixtures.event))
    unwrap(await db.from('calendar_events').delete().eq('id', fixtures.event).eq('title', tag))
  }
  if (fixtures.buildings.length) unwrap(await db.from('buildings').delete().in('id', fixtures.buildings).eq('name', tag))
  if (fixtures.cards.length) unwrap(await db.from('cards').delete().in('id', fixtures.cards))
  if (fixtures.assets.length) unwrap(await db.from('informal_assets').delete().in('id', fixtures.assets))
  for (const [table, ids] of [['calendar_events', [fixtures.event].filter(Boolean)], ['cards', fixtures.cards], ['buildings', fixtures.buildings], ['informal_assets', fixtures.assets]]) {
    if (ids.length) assert.equal(unwrap(await db.from(table).select('id').in('id', ids)).length, 0, `${table} cleanup`)
  }
  result.cleaned = true
  writeFileSync(process.env.REHEARSAL_RESULT, JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
}
