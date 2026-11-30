// Real demo reads only. Inject slow/failing replies; never write business data.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const pin = process.env.AUDIT_TEST_PIN
assert.ok(pin, 'AUDIT_TEST_PIN required')
const base = process.env.AUDIT_URL ?? 'http://127.0.0.1:5196'
assert.ok(['http://127.0.0.1:5196', 'http://127.0.0.1:5197', 'https://chinese-territory-app-demo.vercel.app'].includes(base))
const enabled = process.env.AUDIT_MAP_RETENTION !== 'false'
// Serve local candidate bytes at the registered demo origin so Naver can load.
// This affects only this isolated browser, never the public deployment.
const origin = 'https://chinese-territory-app-demo.vercel.app'
const out = process.env.AUDIT_OUTPUT ?? 'backups/personal-map-20261130/ui'
mkdirSync(out, { recursive: true })
const reads = [], blocked = [], errors = [], results = []
const readRpcs = new Set(['get_user_directory', 'get_my_notification_feed', 'get_recipient_return_visit_card_ids', 'get_card_summaries', 'get_card_boundaries_meta', 'territory_sync_clock', 'get_territory_changes', 'get_building_changes'])
const authRpcs = new Set(['auth_login', 'verify_session', 'auth_record_auto_login'])
let phase = 'login', pending = 0, last = performance.now(), slow = false, fail = false
let name, cardId, informalId
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
const page = await context.newPage()
// The demo account has historical October assignments, not today's service.
// Keep timers running normally; only browser Date is fixed. No DB dates change.
await page.clock.setFixedTime(new Date('2026-10-23T03:00:00Z'))
page.on('pageerror', error => errors.push({ message: error.message, stack: error.stack }))
await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url()), method = request.method()
  // Vite preview serves index.html for this hosting-only telemetry endpoint.
  // Do not execute that HTML as JavaScript or send verification analytics.
  if (url.origin === origin && url.pathname.startsWith('/_vercel/')) return route.fulfill({ status: 204 })
  if (url.origin === origin && base !== origin) {
    const response = await route.fetch({ url: `${base}${url.pathname}${url.search}` })
    return route.fulfill({ response })
  }
  if (!url.hostname.endsWith('.supabase.co')) {
    return url.origin === origin || /\.(naver\.com|naver\.net|pstatic\.net|naveropenapi\.com)$/.test(url.hostname)
      ? route.continue() : route.abort()
  }
  if (url.origin !== 'https://itjlykpjmlcvanqpmkmc.supabase.co') { blocked.push('Non-demo database'); return route.abort() }
  const table = url.pathname.replace('/rest/v1/', ''), rpc = table.replace('rpc/', '')
  if (rpc === 'auto_close_stale_sessions') return route.fulfill({ json: null })
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !(method === 'POST' && table.startsWith('rpc/') && (readRpcs.has(rpc) || authRpcs.has(rpc)))) {
    blocked.push({ table, method }); return route.abort()
  }
  const row = { table, method, phase, select: url.searchParams.get('select'), scoped: url.searchParams.has('id') || url.searchParams.has('card_id') || url.searchParams.has('unit_id'), started: performance.now() }
  reads.push(row); pending++
  try {
    await new Promise(resolve => setTimeout(resolve, 150 + (slow && table === 'calendar_events' ? 3000 : 0)))
    if (fail && table === 'calendar_events') {
      row.injected = true; row.status = 503
      await route.fulfill({ status: 503, json: { message: 'Injected map check failure' } })
    } else {
      const response = await route.fetch(), body = await response.body()
      row.status = response.status(); row.bytes = body.length
      let data
      try { data = JSON.parse(body.toString()) } catch { /* Non-JSON is not fixture data. */ }
      if (rpc === 'auth_login') { assert.equal(data[0]?.role, 'user'); name = data[0].name }
      if (table === 'cards' && Array.isArray(data)) {
        const own = data.find(card => card.card_assignments?.some(assignment => assignment.user_name === name))
        if (own) cardId = own.id
      }
      if (!cardId && table === 'service_sessions' && Array.isArray(data)) {
        const own = data.find(session => session.user_name === name && (session.primary_card_id || session.assigned_card_id))
        if (own) cardId = own.primary_card_id || own.assigned_card_id
      }
      if (!cardId && table === 'calendar_events' && Array.isArray(data)) {
        const own = data.flatMap(event => event.event_card_assignments ?? []).find(assignment => assignment.user_name === name && assignment.assigned_card_id)
        if (own) cardId = own.assigned_card_id
      }
      if (table === 'informal_assets' && Array.isArray(data)) informalId ??= data.find(asset => !asset.archived && asset.lat && asset.lng)?.id
      await route.fulfill({ response, body })
    }
  } catch (error) { row.error = error.message; await route.abort().catch(() => {}) }
  finally { row.finished = performance.now(); pending--; last = performance.now() }
})
const settle = async () => {
  const start = performance.now()
  while (pending || performance.now() - Math.max(start, last) < 1200) {
    assert.ok(performance.now() - start < 90000, 'Requests did not settle')
    await page.waitForTimeout(50)
  }
}
// Exercise the same router entry as a link without modifying the demo's assignments.
const navigate = async path => {
  await page.evaluate(path => {
    history.pushState({ ...history.state, key: crypto.randomUUID() }, '', path)
    dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  }, path)
}
const capture = async label => {
  await settle()
  const rows = reads.filter(row => row.phase === phase)
  const result = { label, requests: rows.length, bytes: rows.reduce((total, row) => total + (row.bytes ?? 0), 0),
    byTable: Object.fromEntries([...new Set(rows.map(row => row.table))].map(table => [table, rows.filter(row => row.table === table).length])) }
  results.push(result)
  await page.screenshot({ path: `${out}/${label}.png` })
  return result
}
try {
  await page.goto(origin)
  await page.locator('#login-id').fill('봉사자'); await page.locator('#pin').fill(pin)
  await page.locator('.login-form button[type=submit]').click()
  await page.locator('.mh-page').waitFor({ timeout: 60000 }); await settle()
  await page.locator('.bottom-nav').getByRole('button', { name: '나의 봉사', exact: true }).click()
  await settle()
  assert.ok(cardId, 'Need an existing personal card fixture')
  assert.ok(informalId, 'Need an existing informal place fixture')
  for (const [kind, id] of [['cardId', cardId], ['informalId', informalId]]) {
    for (let lap = 1; lap <= 2; lap++) {
      phase = `${kind}-${lap}-enter`; slow = lap === 2
      await navigate(`/map?${kind}=${id}`)
      if (enabled && slow) {
        await page.getByText('데이터 불러오는 중...', { exact: true }).waitFor({ timeout: 10000 })
        assert.equal(await page.locator('.naver-map-canvas').count(), 0, 'Map must wait for its new scope check')
      }
      const entry = await capture(phase); slow = false
      assert.ok(await page.locator('.naver-map-canvas').count(), 'Actual map must mount')
      if (enabled) {
        for (const table of ['return_visits', 'return_visit_logs', 'app_settings']) assert.equal(entry.byTable[table] ?? 0, 0)
        assert.equal(reads.filter(row => row.phase === phase && row.table === 'buildings' && !row.scoped && row.select?.includes('units(')).length, 0)
      }
      phase = `${kind}-${lap}-return`
      await page.goBack()
      const back = await capture(phase)
      assert.equal(new URL(page.url()).pathname, '/territory')
      if (enabled) assert.deepEqual(Object.keys(back.byTable).filter(table => table !== 'rpc/get_my_notification_feed'), [],
        'Return must retain store reads; header notification remount is a separate existing cost')
    }
  }
  if (enabled) {
    phase = 'failed-check'; fail = true
    await navigate(`/map?cardId=${cardId}`)
    await page.getByRole('button', { name: '다시 시도', exact: true }).waitFor({ timeout: 60000 })
    await capture(phase)
    assert.equal(await page.locator('.naver-map-canvas').count(), 0)
    phase = 'retry'; fail = false
    await page.getByRole('button', { name: '다시 시도', exact: true }).click()
    await capture(phase)
    assert.ok(await page.locator('.naver-map-canvas').count())
    phase = 'cold-map'
    await page.reload({ waitUntil: 'domcontentloaded' })
    const cold = await capture(phase)
    assert.ok(await page.locator('.naver-map-canvas').count())
    assert.equal(cold.byTable.card_assignments, 1, 'Complete cold snapshot must not be repeated by the entry check')
    assert.equal(cold.byTable.informal_assets, 1)
  }
  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(reads.filter(row => row.error || (row.status >= 400 && !row.injected)), [])
} finally {
  writeFileSync(`${out}/result.json`, JSON.stringify({ base, enabled, results, reads, blocked, errors }, null, 2))
  await page.screenshot({ path: `${out}/last.png` }).catch(() => {})
  await context.close(); await browser.close()
}
console.log(JSON.stringify({ results, blocked, errors }))
