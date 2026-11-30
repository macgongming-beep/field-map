import assert from 'node:assert/strict'
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const output = resolve(process.env.LAYOUT_OUTPUT || 'backups/standalone-viewport')
mkdirSync(output, { recursive: true })
const build = process.env.LAYOUT_BUILD_DIR
const after = (build ? readdirSync(`${build}/assets`).filter(n => n.endsWith('.css')).map(n => `${build}/assets/${n}`)
  : ['src/index.css', 'src/App.css']).map(p => readFileSync(p, 'utf8')).join('\n')
const before = ['src/index.css', 'src/App.css'].map(p => execFileSync('git', ['show', `46b8e07:${p}`], { encoding: 'utf8' })).join('\n')
const results = []
for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true })
    await context.route('**/*', route => route.abort())
    const page = await context.newPage()
    for (const [version, css] of [['before', before], ['after', after]]) for (const installed of [false, true]) {
      // Reproduce the user's measured CSS units: vh=874, svh=dvh=812.
      // This models their geometry, not the physical iOS webview/compositor.
      const modeled = css.replace(/100(?:svh|dvh)/g, '812px')
        .replace(/\(display-mode:\s*standalone\)/g, installed ? '(min-width: 0px)' : '(min-width: 99999px)')
      await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
        <style>${modeled}</style><div id="root"><main class="app-shell app-shell--tab-layout">
        <div class="mobile-route-content"><div style="height:1800px"></div><input aria-label="Search"><button id="last">Last item</button></div>
        <nav class="bottom-nav">${['홈', '캘린더', '나의 봉사', '구역', '설정'].map(label => `<button><svg width="24" height="24"></svg>${label}</button>`).join('')}</nav></main></div>`)
      await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '34px'))
      for (const scale of ['normal', 'large', 'x-large']) {
        await page.evaluate(scale => { document.documentElement.dataset.fontScale = scale }, scale)
        for (const scroll of [0, 99999]) {
          await page.locator('.mobile-route-content').evaluate((el, value) => { el.scrollTop = value }, scroll)
          const row = await page.evaluate(() => ({
            shell: document.querySelector('.app-shell').getBoundingClientRect().toJSON(),
            nav: document.querySelector('.bottom-nav').getBoundingClientRect().toJSON(),
          }))
          const expected = installed && version === 'after' ? 874 : 812
          assert.ok(Math.abs(row.shell.bottom - expected) < 1, JSON.stringify({ version, installed, scale, row }))
          assert.ok(Math.abs(row.nav.bottom - expected) < 1)
          if (scale === 'normal') assert.equal(row.nav.height, 89)
          results.push({ name, version, installed, scale, scroll, expected, ...row })
        }
      }
      await page.evaluate(() => { document.documentElement.dataset.fontScale = 'normal' })
      await page.screenshot({ path: `${output}/${name}-${version}-${installed ? 'installed' : 'browser'}.png` })
      if (installed && version === 'after') {
        // Separate resize/input regression check, NOT real iOS keyboard emulation.
        await page.setViewportSize({ width: 402, height: 430 })
        await page.getByRole('textbox').focus()
        await page.getByRole('textbox').scrollIntoViewIfNeeded()
        const input = await page.getByRole('textbox').boundingBox(), nav = await page.locator('.bottom-nav').boundingBox()
        assert.ok(input.y >= 0 && input.y + input.height <= nav.y + 1)
        assert.ok(Math.abs(nav.y + nav.height - 430) < 1)
        await page.setViewportSize({ width: 402, height: 874 })
      }
    }
    await context.close()
  } finally { await browser.close() }
}
writeFileSync(`${output}/results.json`, JSON.stringify(results, null, 2))
console.log(`Passed ${results.length} measured-geometry cases; installed bottom 812 -> 874, browser unchanged`)
