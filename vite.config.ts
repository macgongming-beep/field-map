import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { normalizeSentryDsn } from './src/lib/sentryDsn'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  normalizeSentryDsn(process.env.VITE_SENTRY_DSN ?? env.VITE_SENTRY_DSN)
  const isDemo = (process.env.VITE_DEMO_MODE || env.VITE_DEMO_MODE) === 'true'
  const appLabel = env.VITE_APP_LABEL?.trim() || (isDemo ? 'DEMO' : '')
  const installName = env.VITE_APP_NAME?.trim() || (isDemo ? 'Field Map DEMO' : 'Field Map')
  const appTitle = appLabel ? `${installName} - ${appLabel}` : installName
  const buildId = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
  const appUrl = env.VITE_APP_URL?.trim() || (isDemo ? 'https://chinese-territory-app-demo.vercel.app/' : '')
  const appDescription = env.VITE_APP_DESCRIPTION?.trim() || (isDemo
    ? 'Field Map 데모 버전입니다. 자유롭게 기능을 둘러보세요.'
    : '회중 구역과 봉사 활동을 관리하는 Field Map입니다.')

  return {
  plugins: [
    react(),
    {
      name: 'field-map-build-metadata',
      transformIndexHtml(html) {
        return html
          .replaceAll('__FIELD_MAP_TITLE__', appTitle)
          .replaceAll('__FIELD_MAP_DESCRIPTION__', appDescription)
          .replaceAll('__FIELD_MAP_URL__', appUrl)
          .replaceAll('__FIELD_MAP_BUILD__', buildId)
      },
    },
    VitePWA({
      registerType: 'prompt',
      strategies: 'injectManifest',
      srcDir: 'src/lib',
      filename: 'sw.ts',
      injectRegister: false, // src/lib/pwa.ts에서 직접 등록
      includeAssets: ['favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: installName,
        short_name: installName,
        description: appDescription,
        theme_color: '#1A1A1A',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        lang: 'ko',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp}'],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        // ⚠ 예전에는 경로로 desktop/mobile/map 청크를 강제로 갈랐다. 그러면
        // lazy() 경계가 무너져 Vite 가 desktop 청크까지 modulepreload 에 넣고,
        // 폰이 PC 전용 코드를 통째로 받는다 (실측 495KB → 아래 참고).
        // 라이브러리만 묶고 나머지는 import 그래프를 따르게 둔다.
        manualChunks(id) {
          if (id.includes('node_modules')) return 'vendor'
          return undefined
        },
      },
    },
  },
  }
})
