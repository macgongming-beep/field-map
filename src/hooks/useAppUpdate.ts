// PWA 업데이트 상태 + 적용 훅
import { useCallback, useState, useSyncExternalStore } from 'react'
import { applyUpdate, checkForUpdate, isUpdateAvailable, onUpdateAvailable } from '../lib/pwa'
import { showToast } from '../lib/toast'
import { msg } from '../lib/msg'

export function useAppUpdate() {
  const updateAvailable = useSyncExternalStore(onUpdateAvailable, isUpdateAvailable, () => false)
  const [checking, setChecking] = useState(false)
  const [checkFailed, setCheckFailed] = useState(false)
  const [applying, setApplying] = useState(false)

  const check = useCallback(async () => {
    setChecking(true)
    setCheckFailed(false)
    try {
      return await checkForUpdate()
    } catch {
      setCheckFailed(true)
      return null
    } finally {
      setChecking(false)
    }
  }, [])

  const apply = useCallback(async () => {
    setApplying(true)
    try {
      await applyUpdate()
    } catch {
      showToast(msg('업데이트를 적용하지 못했습니다. 잠시 후 다시 눌러 주세요.'), 'error')
    } finally {
      setApplying(false)
    }
  }, [])

  return { updateAvailable, checking, checkFailed, applying, check, apply }
}
