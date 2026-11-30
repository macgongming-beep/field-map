// Demo-only reads; inject slow/failing responses without modifying business data.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const pin = process.env.AUDIT_TEST_PIN
assert.ok(pin, 'Set AUDIT_TEST_PIN for the authorized demo account')
const base = process.env.AUDIT_URL ?? 'http://127.0.0.1:5196'
assert.ok(['http://127.0.0.1:5196', 'http://127.0.0.1:5197', 'https://chinese-territory-app-demo.vercel.app'].includes(base))
const out = process.env.AUDIT_OUTPUT ?? 'backups/route-startup-20261130/ui'
const enabled = process.env.AUDIT_ROUTE_READY !== 'false'
mkdirSync(out, { recursive: true })
const readRpcs = new Set(['get_user_directory', 'get_my_notification_feed', 'get_recipient_return_visit_card_ids', 'get_card_summaries', 'get_card_boundaries_meta', 'territory_sync_clock', 'get_territory_changes', 'get_building_changes'])
const authRpcs = new Set(['auth_login', 'verify_session', 'auth_record_auto_login'])
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
const page = await context.newPage()
const reads = [], blocked = [], errors = [], results = []
let hold = false, fail = false, pending = 0, phase = 'login', last = performance.now()
const settle = async () => {
  const start = performance.now()
  while (pending || performance.now() - Math.max(start, last) < 1000) {
    assert.ok(performance.now() - start < 90000, 'Requests did not settle')
    await page.waitForTimeout(50)
  }
}
await page.addInitScript(() => {
  window.__startupTrace = []
  const sample = () => {
    const home = document.querySelector('.mh-page'), boot = Boolean(document.getElementById('app-startup'))
    const row = { at: performance.now(), boot, home: Boolean(home), top: home?.getBoundingClientRect().top ?? null, path: location.pathname }
    const last = window.__startupTrace.at(-1)
    if (!last || ['boot', 'home', 'top', 'path'].some(key => row[key] !== last[key])) window.__startupTrace.push(row)
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
})
page.on('pageerror', error => errors.push(error.message))
await context.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url()), method = request.method()
  if (!url.hostname.endsWith('.supabase.co')) return url.origin === new URL(base).origin ? route.continue() : route.abort()
  if (url.origin !== 'https://itjlykpjmlcvanqpmkmc.supabase.co') {
    blocked.push('Non-demo DB'); return route.abort()
  }
  const table = url.pathname.replace('/rest/v1/', ''), rpc = table.replace('rpc/', '')
  if (rpc === 'auto_close_stale_sessions') return route.fulfill({ json: null })
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !(method === 'POST' && table.startsWith('rpc/') && (readRpcs.has(rpc) || authRpcs.has(rpc)))) {
    blocked.push({ table, method }); return route.abort()
  }
  const row = { table, method, phase, started: performance.now() }
  reads.push(row); pending++
  try {
    await new Promise(resolve => setTimeout(resolve, 150 + (hold && table === 'buildings' ? 5000 : 0)))
    if (fail && table === 'buildings') {
      row.injected = true; row.status = 503
      await route.fulfill({ status: 503, json: { message: 'Demo injected unavailable', code: 'STARTUP_TEST' } })
    } else {
      const response = await route.fetch(), body = await response.body()
      row.status = response.status(); row.bytes = body.length
      if (rpc === 'auth_login') assert.equal(JSON.parse(body.toString())[0]?.role, 'user')
      await route.fulfill({ response, body })
    }
  } catch (error) { row.error = error.message; await route.abort().catch(() => {}) }
  finally { row.finished = performance.now(); pending--; last = performance.now() }
})
try {
  await page.goto(base)
  await page.locator('#login-id').fill('봉사자')
  await page.locator('#pin').fill(pin)
  await page.locator('.login-form button[type=submit]').click()
  await page.locator('.mh-page').waitFor({ timeout: 60000 }); await settle()
  phase = 'slow-reload'; hold = true
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => Boolean(document.querySelector('.mh-page')), null, { timeout: 60000 })
  const early = await page.evaluate(() => ({ boot: Boolean(document.getElementById('app-startup')), top: document.querySelector('.mh-page').getBoundingClientRect().top, height: innerHeight }))
  assert.equal(early.boot, !enabled)
  assert.equal(early.top < early.height, enabled)
  assert.ok(pending > 0, 'Must observe home while territory is still pending')
  await page.screenshot({ path: `${out}/slow-home.png` })
  await settle(); hold = false
  results.push({ name: phase, early, trace: await page.evaluate(() => window.__startupTrace) })
  if (enabled) {
    phase = 'failed-reload'; fail = true
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.mh-page').waitFor({ timeout: 60000 }); await settle()
    assert.equal(await page.locator('#app-startup').count(), 0)
    assert.equal(await page.locator('.app-loading').count(), 0)
    assert.ok(await page.locator('.mh-page').isVisible())
    await page.screenshot({ path: `${out}/failed-home-retained.png` })
    await page.locator('.bottom-nav').getByRole('button', { name: '나의 봉사', exact: true }).click()
    await settle()
    await page.locator('.mt-restaurant-btn').click()
    const retry = page.getByRole('button', { name: '다시 시도', exact: true })
    await retry.waitFor({ timeout: 60000 })
    assert.equal(await page.locator('.restaurant-service-sheet').count(), 0)
    await page.screenshot({ path: `${out}/tool-retry-gate.png` })
    phase = 'failed-retry'; await retry.click(); await settle()
    await retry.waitFor()
    results.push({ name: phase, homeSessionSurvived: await page.locator('.bottom-nav').count(), territoryStillGated: true })
    phase = 'successful-retry'; fail = false; hold = true
    await retry.click()
    await page.getByText('불러오는 중...', { exact: true }).waitFor()
    await page.screenshot({ path: `${out}/tool-wait-gate.png` })
    await settle(); hold = false
    assert.equal(await retry.count(), 0)
    assert.ok(await page.locator('.restaurant-service-sheet').count(), 'Complete restaurant tool must open after retry')
    await page.screenshot({ path: `${out}/tool-ready.png` })
    results.push({ name: phase, completeToolVisible: true })
  }
  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  assert.deepEqual(reads.filter(row => row.error || (row.status >= 400 && !row.injected)), [])
} finally {
  writeFileSync(`${out}/result.json`, JSON.stringify({ base, enabled, results, reads, blocked, errors }, null, 2))
  await page.screenshot({ path: `${out}/last.png` }).catch(() => {})
  await context.close(); await browser.close()
}
console.log(JSON.stringify({ results, requests: reads.length, blocked, errors }))
