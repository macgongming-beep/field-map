import { useState } from 'react'
import { useAppUpdate } from '../hooks/useAppUpdate'
import { msg } from '../lib/msg'

export function AppUpdateCard({ variant = 'desktop' }: { variant?: 'desktop' | 'mobile' }) {
  const { updateAvailable, checking, checkFailed, applying, check, apply } = useAppUpdate()
  const [checked, setChecked] = useState(false)
  const build = document.querySelector<HTMLMetaElement>('meta[name="field-map-build"]')?.content
  const buildId = build && /^\d{14}$/.test(build) ? build : null

  async function handleCheck() {
    setChecked(false)
    setChecked(await check() === false)
  }

  const status = updateAvailable ? msg('업데이트가 있습니다')
    : checking ? msg('확인 중...')
      : checkFailed ? msg('업데이트를 확인하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.')
        : checked ? msg('방금 확인했습니다. 새 업데이트가 없습니다.')
          : msg('새 버전 확인')

  return (
    <section className={variant === 'desktop' ? 'desk-card ds-card' : undefined}
      aria-label={msg('앱 업데이트')}
      style={variant === 'mobile' ? { background: 'var(--surface, #fff)', border: '1px solid var(--line)', borderRadius: 8, padding: 16 } : undefined}>
      <h2 style={{ margin: '0 0 8px', fontSize: 15 }}>{msg('앱 업데이트')}</h2>
      <p role="status" style={{ margin: '0 0 8px', fontSize: 14, overflowWrap: 'anywhere' }}>{status}</p>
      <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--muted)', overflowWrap: 'anywhere' }}>
        {buildId ? msg('실행 버전: {version}', { version: buildId }) : msg('실행 버전 정보 없음')}
      </p>
      <button type="button" className="ds-btn" onClick={updateAvailable ? apply : handleCheck}
        disabled={checking || applying} style={{ minHeight: 44, maxWidth: '100%', whiteSpace: 'normal' }}>
        {applying ? msg('다시 불러오는 중...') : updateAvailable ? msg('지금 업데이트')
          : checking ? msg('확인 중...') : msg('업데이트 확인')}
      </button>
    </section>
  )
}
