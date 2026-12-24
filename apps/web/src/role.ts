import { createContext, useContext } from 'react'
import type { Role } from '@ledger/shared'

export const RoleContext = createContext<Role>('owner')
/** Whether this page may show what changes something or belongs to the owner's work. The server decides on its own what it answers. */
export const useIsOwner = () => useContext(RoleContext) === 'owner'

let channel: BroadcastChannel | undefined

/** Loads the page anew, so nothing that the last login loaded stays in memory. Other tabs share the cookie and do the same. */
export function startOver(path: string) {
  sessionStorage.clear()
  channel?.postMessage(null)
  // Another path replaces this one, the same one is only loaded again.
  if (location.pathname + location.search === path) location.reload()
  else location.replace(path)
}

/** Another tab changed the login, or the browser brings back a page as it was left. */
export function watchLogins() {
  const again = () => {
    sessionStorage.clear()
    location.reload()
  }
  channel = new BroadcastChannel('ledger:login')
  channel.addEventListener('message', again)
  window.addEventListener('pageshow', event => { if (event.persisted) again() })
}
