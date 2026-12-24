import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FamilyLogin } from '@ledger/shared'
import { api, message } from './api'
import { Button } from './components'
import { ReadState } from './display'
import styles from './styles/ui.module.css'

export function FamilySettings() {
  const family = useQuery({ queryKey: ['family-login'], queryFn: api.familyLogin })
  const cache = useQueryClient()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const active = family.data?.active
  const run = async (action: () => Promise<FamilyLogin>, done: string) => {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      cache.setQueryData(['family-login'], await action())
      setPassword('')
      setStatus(done)
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }
  return <>
    <p className={styles.note}>家人在同一个登录页输入这个密码，可以查看总览、流水、分类、账户和投资，不能修改，也看不到导入、待处理和设置。</p>
    <ReadState query={family}>
      <form className={styles.actions} onSubmit={event => {
        event.preventDefault()
        void run(() => api.setFamilyPassword(password), active ? '已更换。家人需要用新密码重新登录。' : '已设置。')
      }}>
        <label>{active ? '新密码' : '家人密码'}<input className={styles.input} type="password" name="family-password" autoComplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore="true"
          placeholder="至少 8 个字符" minLength={8} maxLength={1024} required value={password} onChange={event => setPassword(event.target.value)} /></label>
        <Button secondary disabled={busy || !password}>{active ? '更换' : '设置'}</Button>
        {active && <Button type="button" secondary disabled={busy} onClick={() => void run(api.removeFamilyPassword, '已移除。家人不能再登录。')}>移除</Button>}
      </form>
    </ReadState>
    {status && <p role="status" className={styles.muted}>{status}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </>
}
