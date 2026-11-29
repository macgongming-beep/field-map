import { createRoot } from 'react-dom/client'
import { useStore } from '../../src/hooks/useStore'

const actor = JSON.parse(sessionStorage.getItem('freshness_actor')!)
export function Harness() {
  const store = useStore(new URLSearchParams(location.search).has('auto'), actor.role, undefined, 'full', actor.name)
  Object.assign(window, { freshnessStore: store })
  return <p>Shared read rehearsal ready</p>
}
const root = createRoot(document.getElementById('root')!)
root.render(<Harness />)
Object.assign(window, { disposeFreshness: () => root.unmount() })
