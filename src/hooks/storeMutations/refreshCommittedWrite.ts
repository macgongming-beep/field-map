import { getAuthToken } from '../../lib/authToken'
import { msg } from '../../lib/msg'
import { showToast } from '../../lib/toast'
import { withLoadDeadline } from '../../lib/loadDeadline'

/** Only call after a confirmed write. Retrying this action must never repeat the write. */
export function createCommittedWriteRefresh(read: () => Promise<void>) {
  const sessionToken = () => {
    try { return getAuthToken() }
    catch { return undefined }
  }
  const token = sessionToken()
  return async (successMessage?: string, failureMessage?: string): Promise<void> => {
    let pending = false
    const refresh = async (retry: boolean) => {
      if (pending || token === undefined || sessionToken() !== token) return
      pending = true
      try {
        await withLoadDeadline(read(), 45_000)
        if (sessionToken() !== token) return
        if (retry) showToast(msg('자료를 새로 불러왔습니다'))
        else if (successMessage) showToast(successMessage)
      } catch (error) {
        if (sessionToken() !== token) return
        console.error('Committed write refresh failed', error)
        showToast(failureMessage ?? msg('변경은 저장됐지만 화면을 갱신하지 못했습니다. 다시 저장하지 말고 자료를 새로 불러와 주세요.'), 'error', {
          label: msg('다시 불러오기'),
          onClick: () => { void refresh(true) },
        })
      } finally {
        pending = false
      }
    }
    await refresh(false)
  }
}
