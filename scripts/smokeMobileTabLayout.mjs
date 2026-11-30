import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = resolve(process.env.LAYOUT_OUTPUT || 'backups/mobile-tab-layout')
mkdirSync(output, { recursive: true })
const build = process.env.LAYOUT_BUILD_DIR
const css = (build ? readdirSync(`${build}/assets`).filter(name => name.endsWith('.css')).map(name => `${build}/assets/${name}`)
  : ['src/index.css', 'src/App.css']).map(path => readFileSync(path, 'utf8')).join('\n')
const results = []
for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await context.route('**/*', route => route.abort())
    const page = await context.newPage()
    // This is layout simulation, not a physical installed-iPhone reproduction.
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
      <style>${css.replace(/\(display-mode:\s*standalone\)/g, '(min-width: 0px)')}</style>
      <div id="root"><main class="app-shell app-shell--tab-layout"><div class="mobile-route-content">
      <header class="app-header--mobile">Header</header><section id="content"></section><input aria-label="Search"><button id="last">Last item</button></div>
      <nav class="bottom-nav">${['홈', '캘린더', '나의 봉사', '구역', '설정'].map(label => `<button><svg width="24" height="24"></svg>${label}</button>`).join('')}</nav></main></div>`)
    for (const width of [359, 390, 430, 760]) for (const scale of ['normal', 'large', 'x-large']) {
      await page.evaluate(scale => { document.documentElement.dataset.fontScale = scale }, scale)
      for (const inset of [0, 34, 100]) for (const height of [300, 2400, 300]) {
        await page.setViewportSize({ width, height: 844 })
        await page.evaluate(({ inset, height }) => {
          document.documentElement.style.setProperty('--safe-bottom', `${inset}px`)
          document.querySelector('#content').style.height = `${height}px`
        }, { inset, height })
        for (const scroll of [0, 9999]) {
          await page.locator('.mobile-route-content').evaluate((el, scroll) => { el.scrollTop = scroll }, scroll)
          const row = await page.evaluate(() => {
            const nav = document.querySelector('.bottom-nav'), content = document.querySelector('.mobile-route-content')
            return { nav: nav.getBoundingClientRect().toJSON(), content: content.getBoundingClientRect().toJSON(), position: getComputedStyle(nav).position,
              documentHeight: document.documentElement.scrollHeight, viewport: innerHeight, scrollTop: content.scrollTop,
              padding: parseFloat(getComputedStyle(nav).paddingBottom), zoom: Number(getComputedStyle(document.querySelector('#root')).zoom),
              buttonsFit: [...nav.children].every(button => button.scrollWidth <= button.clientWidth + 1) }
          })
          assert.equal(row.position, 'relative')
          assert.ok(Math.abs(row.nav.bottom - row.viewport) < 2, JSON.stringify(row))
          assert.ok(Math.abs(row.content.bottom - row.nav.top) < 2, JSON.stringify(row))
          assert.ok(row.documentHeight <= row.viewport + 2, JSON.stringify(row))
          assert.ok(Math.abs(row.padding * row.zoom - Math.max(6 * row.zoom, inset)) < 1)
          assert.ok(row.nav.height < 100 + inset && row.nav.x >= -1 && row.nav.right <= width + 1)
          assert.ok(row.buttonsFit)
          if (height === 2400 && scroll) assert.ok(row.scrollTop > 500)
          results.push({ name, width, scale, inset, height, scroll, ...row })
        }
      }
      // A compact viewport exercises shrink/reflow; it is not iOS keyboard emulation.
      await page.locator('#content').evaluate(el => { el.style.height = '1800px' })
      await page.setViewportSize({ width, height: 430 })
      await page.getByRole('textbox', { name: 'Search' }).focus()
      await page.getByRole('textbox', { name: 'Search' }).scrollIntoViewIfNeeded()
      const input = await page.getByRole('textbox', { name: 'Search' }).boundingBox()
      const nav = await page.locator('.bottom-nav').boundingBox()
      assert.ok(input.y >= 0 && input.y + input.height <= nav.y + 1)
      assert.ok(Math.abs(nav.y + nav.height - 430) < 2)
      await page.setViewportSize({ width, height: 844 })
      await page.locator('#last').scrollIntoViewIfNeeded()
      const last = await page.locator('#last').boundingBox()
      const restored = await page.locator('.bottom-nav').boundingBox()
      assert.ok(last.y + last.height <= restored.y + 1)
      if (width === 390) await page.screenshot({ path: `${output}/${name}-${scale}.png` })
    }
    await context.close()
  } finally { await browser.close() }
}
writeFileSync(`${output}/results.json`, JSON.stringify(results, null, 2))
console.log(`Passed ${results.length} flow-layout cases plus 24 compact-viewport/input checks`)
