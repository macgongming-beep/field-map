import { createRoot } from 'react-dom/client'
import { useStore } from '../../src/hooks/useStore'

const actor = JSON.parse(sessionStorage.getItem('freshness_actor')!)
export function Harness() {
  const store = useStore(false, actor.role, undefined, 'full', actor.name)
  Object.assign(window, { freshnessStore: store })
  return <p>Shared read rehearsal ready</p>
}
createRoot(document.getElementById('root')!).render(<Harness />)
