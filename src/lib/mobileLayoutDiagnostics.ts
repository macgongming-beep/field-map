const round = (value: number) => Math.round(value * 10) / 10

/** Local, explicit-click diagnostics: no account, content, URL, storage or network. */
export function readMobileLayoutDiagnostics() {
  if (import.meta.env.VITE_DEMO_MODE !== 'true') return null
  const root = document.getElementById('root')
  if (!root) return null
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;box-sizing:content-box;'
  root.appendChild(probe)
  const units: Record<string, number> = {}
  let safeTop = 0, safeBottom = 0
  try {
    for (const unit of ['vh', 'svh', 'dvh']) {
      probe.style.height = `calc(100${unit} / var(--app-zoom, 1))`
      units[unit] = round(probe.getBoundingClientRect().height)
    }
    probe.style.height = '0px'
    probe.style.paddingTop = 'env(safe-area-inset-top, 0px)'
    probe.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)'
    const style = getComputedStyle(probe)
    safeTop = parseFloat(style.paddingTop) || 0
    safeBottom = parseFloat(style.paddingBottom) || 0
  } finally { probe.remove() }
  const measure = (selector: string) => {
    const node = document.querySelector(selector)
    if (!node) return null
    const rect = node.getBoundingClientRect(), style = getComputedStyle(node)
    return {
      top: round(rect.top), bottom: round(rect.bottom), height: round(rect.height), width: round(rect.width),
      position: style.position, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom,
      translate: style.translate, transform: style.transform,
    }
  }
  const vv = window.visualViewport
  const build = document.querySelector<HTMLMetaElement>('meta[name="field-map-build"]')?.content
  return {
    version: 1, build: build && /^\d{14}$/.test(build) ? build : null,
    standalone: { media: matchMedia('(display-mode: standalone)').matches,
      navigator: (navigator as Navigator & { standalone?: boolean }).standalone === true },
    ios: navigator.userAgent.match(/OS (\d+(?:_\d+)*) like Mac OS X/)?.[1]?.replaceAll('_', '.') ?? null,
    screen: { width: screen.width, height: screen.height, availableHeight: screen.availHeight },
    window: { width: innerWidth, height: innerHeight, scrollY: round(scrollY), clientHeight: document.documentElement.clientHeight },
    visual: vv ? { width: round(vv.width), height: round(vv.height), top: round(vv.offsetTop), scale: vv.scale } : null,
    units, safeTop, safeBottom, zoom: getComputedStyle(root).zoom,
    flowLayout: !!document.querySelector('.app-shell--tab-layout'),
    shell: measure('.app-shell'), content: measure('.mobile-route-content'), nav: measure('.bottom-nav'),
  }
}
