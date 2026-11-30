import { useRef, useState } from 'react'
import { readMobileLayoutDiagnostics } from '../lib/mobileLayoutDiagnostics'
import { msg } from '../lib/msg'

export function MobileLayoutDiagnostics() {
  const [report, setReport] = useState('')
  const [copied, setCopied] = useState(false)
  const text = useRef<HTMLTextAreaElement>(null)
  if (import.meta.env.VITE_DEMO_MODE !== 'true') return null
  function inspect() {
    const result = readMobileLayoutDiagnostics()
    setReport(result ? JSON.stringify(result, null, 2) : '')
    setCopied(false)
  }
  async function copy() {
    setCopied(false)
    try {
      await navigator.clipboard.writeText(report)
      setCopied(true)
    } catch {
      text.current?.focus()
      text.current?.select()
    }
  }
  return <section style={{ marginBottom: 16 }} aria-label={msg('화면 점검')}>
    <button type="button" className="ds-btn" onClick={inspect}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 6h6M9 18h6"/></svg>
      {msg('화면 점검')}
    </button>
    {report && <div style={{ marginTop: 8 }}>
      <textarea ref={text} readOnly aria-label={msg('화면 점검 결과')} value={report}
        style={{ display: 'block', width: '100%', height: 160, fontSize: 12, resize: 'vertical' }} />
      <button type="button" className="ds-btn" onClick={() => void copy()} title={msg('점검 결과 복사')} aria-label={msg('점검 결과 복사')}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v13h5"/></svg>
      </button>
      {copied && <span role="status">{msg('점검 결과를 복사했습니다')}</span>}
    </div>}
  </section>
}
