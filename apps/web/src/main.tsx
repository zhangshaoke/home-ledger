import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { Role } from '@ledger/shared'
import { api } from './api'
import { ChatPanel } from './chat'
import { Header } from './components'
import { ReadState } from './display'
import { useDailyImports, useImports } from './hooks'
import { RoleContext, startOver, watchLogins } from './role'
import { detailId, Link, Router, useRoute } from './router'
import { Entrance } from './pages/login'
import { ImportsPage } from './pages/import'
import { TransactionsPage } from './pages/transactions'
import { OverviewPage } from './pages/overview'
import { AccountsPage } from './pages/accounts'
import { CategoriesPage } from './pages/categories'
import { AdvicePage } from './pages/advice'
import { InvestmentsPage } from './pages/investments'
import { SettingsPage } from './pages/settings'
import { UtilitiesPage } from './pages/utilities'
import './styles/tokens.css'
import styles from './styles/ui.module.css'

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

function App() {
  const { path, navigate } = useRoute()
  const [pathname, search] = path.split('?')
  const [expired, setExpired] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const session = useQuery({ queryKey: ['session'], queryFn: api.session, enabled: !expired && pathname !== '/login', staleTime: Infinity })
  const role = session.data?.role
  const last = useRef<Role>()
  if (role) last.current = role
  const isOwner = role === 'owner'
  const reads = isOwner && !expired && pathname !== '/login'
  const imports = useImports(1, reads)
  const dailies = useDailyImports(reads)

  useEffect(() => {
    const expire = () => {
      setExpired(true)
      client.clear()
    }
    window.addEventListener('ledger:session-expired', expire)
    return () => window.removeEventListener('ledger:session-expired', expire)
  }, [])

  useEffect(() => {
    if (pathname === '/imports') navigate('/import' + (search ? `?${search}` : ''), true)
    // The settings were a dialog on this address.
    if (isOwner && pathname === '/' && new URLSearchParams(search).has('ai')) navigate('/settings/ai', true)
  }, [isOwner, navigate, pathname, search])

  if (expired || pathname === '/login') return <Entrance complete={async () => {
    // Whoever logs in again goes on where they were. Another login starts at the beginning.
    const same = !last.current || (await api.session()).role === last.current
    startOver(same && pathname !== '/login' ? path : '/')
  }} />
  if (!role) return <><Header path="/login" /><main className={styles.page}><ReadState query={session}>{null}</ReadState></main></>

  const sync = [...imports.data ?? [], ...dailies.data?.batches ?? []].flatMap(batch => batch.completedAt ? [batch.completedAt] : []).sort().at(-1)
  let page
  if (pathname === '/') page = <OverviewPage />
  else if (pathname === '/transactions') page = <TransactionsPage />
  else if (pathname === '/transactions/categories' || pathname?.startsWith('/transactions/categories/'))
    page = <CategoriesPage selection={pathname.split('/').length === 4 ? detailId(pathname) : undefined} />
  else if (pathname === '/accounts' || pathname?.startsWith('/accounts/'))
    page = <AccountsPage selection={pathname.split('/').length === 3 ? detailId(pathname) : undefined} />
  else if (pathname === '/investments') page = <InvestmentsPage />
  else if (pathname === '/utilities') page = <UtilitiesPage />
  else if (isOwner && pathname === '/advice') page = <AdvicePage />
  else if (isOwner && (pathname === '/import' || pathname === '/imports')) page = <ImportsPage />
  else if (isOwner && (pathname === '/settings' || pathname?.startsWith('/settings/'))) page = <SettingsPage section={pathname.split('/')[2]} />
  else page = <main className={styles.page}><h1>找不到此页面</h1><Link href="/">返回总览</Link></main>
  return <RoleContext.Provider value={role}>
    <Header path={pathname ?? '/'} sync={sync} chat={isOwner ? { open: chatOpen, toggle: () => setChatOpen(!chatOpen) } : undefined} logout={async () => {
      // Without an answer the session may still be open, so the page stays.
      try { await api.logout() } catch { return }
      startOver('/login')
    }} />{page}
    {isOwner && chatOpen && <ChatPanel close={() => setChatOpen(false)} />}
  </RoleContext.Provider>
}

watchLogins()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}><Router><App /></Router></QueryClientProvider>,
)
