import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api'

export const useImports = (page: number, enabled = true) => useQuery({
  queryKey: ['imports', page],
  enabled,
  queryFn: () => api.imports(page),
  placeholderData: keepPreviousData,
})
export const useDailyImports = (enabled = true) => useQuery({ queryKey: ['imports', 'daily'], enabled, queryFn: api.dailyImports })
export const useTransactions = (params: URLSearchParams, hidden = false) => useQuery({
  queryKey: [hidden ? 'hidden-transactions' : 'transactions', params.toString()],
  queryFn: () => hidden ? api.hiddenTransactions(params) : api.transactions(params),
  // Rows of the other list must not stand under this one while it loads.
  placeholderData: (previous, query) => query?.queryKey[0] === (hidden ? 'hidden-transactions' : 'transactions') ? previous : undefined,
})

export function useIntake() {
  const refresh = useRefresh()
  return {
    upload: useMutation({ mutationFn: api.upload, onSuccess: refresh, gcTime: 0 }),
    password: useMutation({
      mutationFn: ({ id, password }: { id: string; password: string }) => api.password(id, password),
      onSuccess: refresh,
      gcTime: 0,
    }),
  }
}

export function useRefresh() {
  const cache = useQueryClient()
  return () => cache.invalidateQueries()
}
