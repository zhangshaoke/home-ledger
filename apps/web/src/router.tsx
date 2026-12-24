import { createContext, useContext, useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react'

const RouteContext = createContext({ path: '/', navigate: (url: string, replace?: boolean) => {
  if (replace) location.replace(url)
  else location.assign(url)
} })

export function Router({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(location.pathname + location.search)
  useEffect(() => {
    const onPop = () => setPath(location.pathname + location.search)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return <RouteContext.Provider value={{ path, navigate(url, replace = false) {
    if (url === path) return
    if (replace) history.replaceState(null, '', url)
    else history.pushState(null, '', url)
    setPath(url)
    if (url.split('?')[0] !== path.split('?')[0]) window.scrollTo(0, 0)
  } }}>{children}</RouteContext.Provider>
}

export const useRoute = () => useContext(RouteContext)
export function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const { navigate } = useRoute()
  return <a {...props} href={href} onClick={e => {
    onClick?.(e)
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(href)
  }} />
}

export function useSearch() {
  const { path, navigate } = useRoute()
  const [pathname, search] = path.split('?')
  const params = new URLSearchParams(search)
  return {
    params, update(values: Record<string, string>, replace = false) {
      const next = new URLSearchParams(params)
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      navigate(next.size ? `${pathname}?${next}` : pathname!, replace)
    },
  }
}

export function detailId(path: string) {
  try { return decodeURIComponent(path.split('/').at(-1) ?? '') }
  catch { return '' }
}
