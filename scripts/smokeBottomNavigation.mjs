import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = resolve(process.env.LAYOUT_OUTPUT || 'backups/bottom-navigation-layout')
mkdirSync(output, { recursive: true })
const css = ['src/index.css', 'src/App.css'].map(path => readFileSync(path, 'utf8')).join('\n')
const results = []
for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await context.route('**/*', route => route.abort())
    const page = await context.newPage()
    // No backend requests or user data: exercise the real styles with short/long pages.
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
      <style>${css}</style><div id="root"><main class="app-shell"><section id="content"></section>
      <nav class="bottom-nav" aria-label="Menu">${['Home', 'Calendar', 'Service', 'Zone', 'Settings'].map(label => `<button type="button"><svg width="1em" height="1em" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16"/></svg>${label}</button>`).join('')}</nav></main></div>`)
    for (const width of [359, 390, 430, 760]) for (const scale of ['normal', 'large', 'x-large']) {
      await page.setViewportSize({ width, height: 844 })
      await page.evaluate(scale => { document.documentElement.dataset.fontScale = scale }, scale)
      for (const height of [300, 2400, 300]) {
        await page.locator('#content').evaluate((el, height) => { el.style.height = `${height}px` }, height)
        for (const scroll of [0, 500, 9999]) {
          await page.evaluate(scroll => window.scrollTo(0, scroll), scroll)
          await page.waitForTimeout(35)
          const row = await page.locator('.bottom-nav').evaluate(el => {
            const rect = el.getBoundingClientRect()
            return { y: rect.y, bottom: rect.bottom, width: rect.width, x: rect.x, height: rect.height, viewport: innerHeight, viewportWidth: innerWidth,
              buttonsFit: [...el.children].every(button => button.scrollWidth <= button.clientWidth + 1) }
          })
          assert.ok(Math.abs(row.bottom - row.viewport) <= 2, JSON.stringify({ name, width, scale, height, scroll, row }))
          assert.ok(row.y >= 0 && row.height < 120)
          assert.ok(row.x >= -1 && row.x + row.width <= row.viewportWidth + 1)
          assert.ok(row.buttonsFit, JSON.stringify({ name, width, scale, row }))
          results.push({ name, width, scale, contentHeight: height, scroll, ...row })
        }
      }
      await page.setViewportSize({ width, height: 660 })
      await page.waitForTimeout(35)
      const resized = await page.locator('.bottom-nav').boundingBox()
      assert.ok(Math.abs(resized.y + resized.height - 660) <= 2)
      if (width === 390) await page.screenshot({ path: `${output}/${name}-${scale}.png` })
    }
    await context.close()
    // Desktop engines do not emulate an installed iOS PWA. Apply only its media
    // rule explicitly, and inject normal/oversized insets to test the CSS bounds.
    const installed = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })
    await installed.route('**/*', route => route.abort())
    const pwa = await installed.newPage()
    await pwa.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
      <style>${css.replace('@media (display-mode: standalone)', '@media (min-width: 0px)')}</style>
      <div id="root"><main class="app-shell"><div style="height:2400px"></div><nav class="bottom-nav">
      ${['홈', '캘린더', '나의 봉사', '구역', '설정'].map(label => `<button type="button"><svg width="24" height="24"></svg>${label}</button>`).join('')}</nav></main></div>`)
    for (const width of [359, 390, 430, 760]) for (const scale of ['normal', 'large', 'x-large']) {
      await pwa.setViewportSize({ width, height: 844 })
      await pwa.evaluate(scale => { document.documentElement.dataset.fontScale = scale }, scale)
      const zoom = scale === 'normal' ? 1 : scale === 'large' ? 1.125 : 1.25
      let normalHeight = 0
      for (const inset of [0, 21, 34, 100]) {
        await pwa.evaluate(inset => document.documentElement.style.setProperty('--safe-bottom', `${inset}px`), inset)
        for (const scroll of [0, 9999]) {
          await pwa.evaluate(scroll => window.scrollTo(0, scroll), scroll)
          const row = await pwa.locator('.bottom-nav').evaluate(el => ({
            bottom: el.getBoundingClientRect().bottom, height: el.getBoundingClientRect().height,
            padding: parseFloat(getComputedStyle(el).paddingBottom),
          }))
          assert.ok(Math.abs(row.bottom - 844) <= 2, JSON.stringify(row))
          assert.ok(Math.abs(row.padding * zoom - Math.max(6 * zoom, Math.min(inset, 34))) < 1, JSON.stringify({ name, width, scale, inset, row }))
          if (inset === 34) normalHeight = row.height
          if (inset === 100) assert.ok(Math.abs(row.height - normalHeight) < 1, 'inflated inset enlarged the menu')
          results.push({ name, width, scale, inset, scroll, installedRuleSimulation: true, ...row })
        }
      }
      if (width === 390) await pwa.screenshot({ path: `${output}/${name}-installed-${scale}.png` })
    }
    await installed.close()
  } finally { await browser.close() }
}
writeFileSync(`${output}/results.json`, JSON.stringify(results, null, 2))
console.log(`Passed ${results.length} layout cases plus 24 viewport resizes; screenshots: ${output}`)
