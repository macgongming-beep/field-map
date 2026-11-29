import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'

assert.equal(process.env.PLAYWRIGHT_ALLOW_WRITES, 'true')
const env = parseEnv(readFileSync(process.env.DEMO_ENV_FILE, 'utf8'))
const origin = 'https://itjlykpjmlcvanqpmkmc.supabase.co'
assert.equal(env.VITE_SUPABASE_URL, origin, 'Demo DB only')
const base = process.env.REHEARSAL_URL ?? 'http://127.0.0.1:5194'
assert.ok(['http://127.0.0.1:5194', 'https://chinese-territory-app-demo.vercel.app'].includes(base), 'Demo UI only')
const output = process.env.RESULT_DIR ?? 'backups/committed-refresh-20261130/ui'
mkdirSync(output, { recursive: true })
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const unwrap = ({ data, error }) => { assert.equal(error, null, error?.message); return data }
const anonymous = createClient(origin, env.VITE_SUPABASE_ANON_KEY, { auth })
const actor = unwrap(await anonymous.rpc('auth_login', { p_login_id: env.TEST_LOGIN_ID, p_pin: env.TEST_LOGIN_PIN,
  p_device_label: 'committed-refresh-ui-test', p_user_agent: 'Disposable demo UI verification' }))[0]
assert.ok(['admin', 'developer'].includes(actor.role))
const db = createClient(origin, env.VITE_SUPABASE_ANON_KEY, { auth, global: { headers: { 'x-session-token': actor.token } } })
const tag = `commit-ui-${randomUUID().slice(0, 8)}`
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE)
const browser = await chromium.launch()
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
if (process.env.UI_LOCAL_PROXY === 'true') {
  assert.equal(base, 'https://chinese-territory-app-demo.vercel.app')
  await context.route(`${base}/**`, async route => {
    if (new URL(route.request().url()).pathname.startsWith('/_vercel/')) return route.fulfill({ contentType: 'application/javascript', body: '' })
    const local = route.request().url().replace(base, 'http://127.0.0.1:5194')
    const response = await route.fetch({ url: local })
    await route.fulfill({ response })
  })
}
page.setDefaultTimeout(30000)
let failure = null
const requests = [], errors = [], cases = []
page.on('pageerror', error => { if (errors.length < 100) errors.push(error.message) })
await context.route('**/*.supabase.co/**', async route => {
  const request = route.request(), url = new URL(request.url())
  assert.equal(url.origin, origin, 'Production traffic forbidden')
  const table = url.pathname.split('/').at(-1), method = request.method()
  requests.push({ table, method })
  if (table === 'auto_close_stale_sessions') return route.fulfill({ json: null })
  if (method === 'GET') {
    await new Promise(resolve => setTimeout(resolve, 700))
    if (table === failure) return route.fulfill({ status: 503, json: { message: 'Controlled demo read failure', code: 'DEMO_READ_FAILURE' } })
  }
  return route.continue()
})
const retry = async () => {
  const before = requests.filter(r => r.method !== 'GET').length
  failure = null
  await page.getByRole('button', { name: '다시 불러오기', exact: true }).last().click()
  await page.getByText('자료를 새로 불러왔습니다', { exact: true }).waitFor()
  assert.equal(requests.filter(r => r.method !== 'GET').length, before, 'Retry must only read')
}
const screenshot = name => page.screenshot({ path: `${output}/${name}.png`, fullPage: false })
const waitReady = async () => {
  await page.locator('.app-loading:visible').waitFor({ state: 'hidden', timeout: 60000 })
  await page.waitForTimeout(1500)
}
let parent
try {
  parent = unwrap(await db.from('informal_assets').insert({ name: `${tag}-parent`, kind: '비공식구역',
    image_url: '', image_path: '', uploaded_by: actor.name, lat: 37.24, lng: 127.18 }).select('id').single()).id
  unwrap(await db.from('informal_assets').insert({ name: `${tag}-other`, kind: '비공식구역',
    image_url: '', image_path: '', uploaded_by: actor.name, lat: 37.24, lng: 127.18 }))
  await page.goto(base)
  await page.locator('input[type=text]').first().fill(env.TEST_LOGIN_ID)
  await page.locator('input[type=password]').fill(env.TEST_LOGIN_PIN)
  await page.locator('button[type=submit]').click()
  await page.locator('input[type=password]').waitFor({ state: 'hidden', timeout: 60000 })
  console.log('Logged into demo UI')
  await page.goto(`${base}/map?informalId=${parent}`)
  await waitReady()
  await page.getByRole('button', { name: '지도 작업', exact: true }).click()
  await page.getByRole('button', { name: '+ 거점', exact: true }).click()
  console.log('PC child editor: picking a point')
  const map = page.locator('.naver-map-canvas').first()
  await map.click({ position: { x: 400, y: 300 } })
  await page.getByPlaceholder('예: 롯데백화점 앞').fill(`${tag}-child`)
  failure = 'event_restaurant_assignments'
  await page.getByRole('button', { name: '저장', exact: true }).click()
  await page.getByText('변경은 저장됐지만 화면을 갱신하지 못했습니다.', { exact: false }).waitFor()
  await page.getByPlaceholder('예: 롯데백화점 앞').waitFor({ state: 'hidden' })
  assert.equal(unwrap(await db.from('informal_assets').select('id').eq('name', `${tag}-child`)).length, 1)
  await screenshot('pc-place-read-failure')
  await retry()
  assert.equal(unwrap(await db.from('informal_assets').select('id').eq('name', `${tag}-child`)).length, 1)
  cases.push('pc-child-save-closes-after-read-failure-retry-no-duplicate')
  // Re-open the same editor without remounting: savingChild must have been released.
  await page.getByRole('button', { name: '지도 작업', exact: true }).click()
  const addPoint = page.getByRole('button', { name: '+ 거점', exact: true })
  if (await addPoint.count()) await addPoint.click()
  else { await page.getByRole('button', { name: '그만 추가', exact: true }).click(); await page.getByRole('button', { name: '지도 작업', exact: true }).click(); await addPoint.click() }
  await map.click({ position: { x: 420, y: 300 } })
  await page.getByPlaceholder('예: 롯데백화점 앞').fill(`${tag}-unsaved`)
  assert.equal(await page.getByRole('button', { name: '저장', exact: true }).isEnabled(), true)
  await page.locator('.cal-modal-foot').getByRole('button', { name: '취소', exact: true }).click()
  cases.push('pc-save-button-reusable')

  await page.goto(`${base}/zone`)
  await waitReady()
  await page.getByRole('tab', { name: /비공식/ }).click()
  await page.getByText('미분류', { exact: true }).click()
  await screenshot('informal-list')
  const other = page.getByText(`${tag}-other`, { exact: true })
  await other.waitFor()
  const section = page.getByText(`${tag}-parent`, { exact: true }).locator('xpath=ancestor::section[1]')
  await section.getByRole('button', { name: '더보기', exact: true }).click()
  await page.getByRole('button', { name: '선택', exact: true }).click()
  await page.getByText(`${tag}-parent`, { exact: true }).click()
  await page.getByRole('button', { name: '삭제', exact: true }).click()
  failure = 'event_restaurant_assignments'
  await page.getByRole('button', { name: '삭제', exact: true }).last().click()
  await page.getByText('변경은 저장됐지만 화면을 갱신하지 못했습니다.', { exact: false }).waitFor()
  assert.equal(unwrap(await db.from('informal_assets').select('id').eq('id', parent)).length, 0)
  assert.equal(await page.getByText(`${tag}-parent`, { exact: true }).count(), 1, 'Failed read preserves previous list')
  await screenshot('delete-complete-stale-list-warning')
  await retry()
  await page.getByText(`${tag}-parent`, { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await other.isVisible(), true)
  cases.push('bulk-delete-completion-read-only-retry-removes-deleted-parent-keeps-other')
  console.log('Delete completion and read-only recovery passed')

  const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#287e58' } }).png().toBuffer()
  await page.locator('input[type=file]').setInputFiles([1, 2].map(n => ({ name: `${tag}-photo-${n}.png`, mimeType: 'image/png', buffer: png })))
  failure = 'event_restaurant_assignments'
  await page.getByRole('button', { name: '2개 업로드', exact: true }).click()
  await page.getByText('2개 자료를 등록했습니다', { exact: true }).waitFor({ timeout: 60000 })
  assert.equal(await page.locator('input[type=file]').isEnabled(), true)
  assert.equal(await page.getByRole('button', { name: '진행 중...', exact: true }).count(), 0)
  assert.equal(unwrap(await db.from('informal_assets').select('id').like('name', `${tag}-photo-%`)).length, 2)
  await screenshot('photos-completed-after-read-failure')
  await retry()
  await page.getByRole('button', { name: '완료 항목 비우기', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: /개 업로드/ }).count(), 0)
  assert.equal(unwrap(await db.from('informal_assets').select('id').like('name', `${tag}-photo-%`)).length, 2)
  cases.push('two-photo-upload-queue-completes-on-failed-read-retry-no-reupload')
  console.log('Photo queue passed')

  await page.goto(`${base}/settings/special-periods`)
  await waitReady()
  const oldLabels = unwrap(await db.from('special_periods').select('label')).map(p => p.label)
  await page.getByRole('button', { name: /새 시즌/ }).click()
  await page.getByPlaceholder('예: 봄 특별봉사 2026').fill(`${tag}-period`)
  await page.getByLabel('시작일', { exact: true }).fill('2035-01-01')
  await page.getByLabel('종료일', { exact: true }).fill('2035-02-01')
  failure = 'special_periods'
  await page.getByRole('button', { name: '시즌 생성', exact: true }).click()
  await page.getByText('변경은 저장됐지만 화면을 갱신하지 못했습니다.', { exact: false }).waitFor()
  await page.getByRole('dialog', { name: '새 특별봉사 시즌' }).waitFor({ state: 'hidden' })
  assert.equal(unwrap(await db.from('special_periods').select('id').eq('label', `${tag}-period`)).length, 1)
  for (const label of oldLabels) assert.ok((await page.getByText(label, { exact: true }).count()) > 0)
  await screenshot('period-created-once-read-failed')
  await retry()
  await page.getByText(`${tag}-period`, { exact: true }).waitFor()
  assert.equal(unwrap(await db.from('special_periods').select('id').eq('label', `${tag}-period`)).length, 1)
  await page.getByRole('button', { name: /새 시즌/ }).click()
  assert.equal(await page.getByPlaceholder('예: 봄 특별봉사 2026').inputValue(), '')
  await page.getByRole('button', { name: '취소', exact: true }).click()
  cases.push('period-creation-closes-keeps-old-data-read-only-retry-no-duplicate')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ cases, pageErrors: errors }))
} catch (error) {
  await screenshot('failure').catch(() => {})
  writeFileSync(`${output}/failure.txt`, `${error.stack}\n${await page.locator('body').innerText().catch(() => '')}`)
  throw error
} finally {
  failure = null
  // Only disposable rows made by this run are eligible for cleanup.
  const assets = unwrap(await db.from('informal_assets').select('id,image_path').like('name', `${tag}%`))
  const paths = assets.map(a => a.image_path).filter(Boolean)
  if (paths.length) {
    const removed = unwrap(await db.storage.from('informal-assets').remove(paths))
    assert.equal(removed.length, paths.length, 'Demo image cleanup must remove every uploaded file')
    for (const path of paths) assert.equal(unwrap(await db.storage.from('informal-assets').list('', { search: path })).filter(file => file.name === path).length, 0)
  }
  if (assets.length) unwrap(await db.from('informal_assets').delete().in('id', assets.map(a => a.id)))
  unwrap(await db.from('special_periods').delete().like('label', `${tag}%`))
  const cleaned = unwrap(await db.from('informal_assets').select('id').like('name', `${tag}%`)).length === 0
    && unwrap(await db.from('special_periods').select('id').like('label', `${tag}%`)).length === 0
  writeFileSync(`${output}/result.json`, JSON.stringify({ base, localProxy: process.env.UI_LOCAL_PROXY === 'true', delayMs: 700, cases, requests, pageErrors: errors, cleaned, removedImages: paths.length }, null, 2))
  await browser.close()
  assert.ok(cleaned)
}
