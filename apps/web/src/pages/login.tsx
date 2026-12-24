import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { provinces } from '@ledger/shared'
import { api, ApiError, message } from '../api'
import { Button, Card, Header, Input } from '../components'
import { ReadState } from '../display'
import { field, Select } from '../forms'
import styles from '../styles/ui.module.css'

/** The login, or the choice of a password while the ledger has none. */
export function Entrance({ complete }: { complete: () => Promise<void> }) {
  const setup = useQuery({ queryKey: ['setup'], queryFn: api.setup, staleTime: Infinity })
  if (!setup.data) return <><Header path="/login" /><main className={styles.login}><ReadState query={setup}>{null}</ReadState></main></>
  return setup.data.needed ? <ChoosePassword complete={complete} /> : <Login complete={complete} />
}

/** Two equal passwords, or an error. */
export function newPassword(form: FormData) {
  // Spaces at the ends are part of a password.
  const [password, repeated] = [String(form.get('password') ?? ''), String(form.get('repeated') ?? '')]
  if ([...password].length < 8) throw new Error('密码至少需要 8 个字符。')
  if (password !== repeated) throw new Error('两次输入的密码不一样。')
  return password
}

export function ChoosePassword({ complete }: { complete: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError('')
    try {
      const password = newPassword(form)
      setBusy(true)
      await api.choosePassword(password, field(form, 'province'))
      await complete()
    } catch (error) {
      setError(error instanceof ApiError && error.status === 404 ? '密码已经设置过了。请刷新页面后登录。' : message(error))
      setBusy(false)
    }
  }
  return <><Header path="/login" /><main className={styles.login}>
    <Card>
      <h1>设置登录密码</h1>
      <p className={styles.muted}>第一次使用，请先设一个密码。以后打开家庭账本都要输入它。</p>
      <form className={styles.loginForm} onSubmit={submit}>
        <label>密码<Input required type="password" autoComplete="new-password" name="password" minLength={8} maxLength={1024} placeholder="至少 8 个字符" /></label>
        <label>再输入一次<Input required type="password" autoComplete="new-password" name="repeated" maxLength={1024} /></label>
        <Select label="所在省份（可以不选）" name="province" options={provinceOptions} empty="不选" />
        <p className={styles.muted}>省份用来显示当地油价，以后可以在「设置」里改。</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <Button disabled={busy} type="submit">{busy ? '保存中…' : '开始使用'}</Button>
      </form>
    </Card>
  </main></>
}
export const provinceOptions = provinces.map(name => ({ id: name, name }))

export function Login({ complete }: { complete: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const password = String(new FormData(form).get('password') ?? '')
    form.reset()
    setBusy(true)
    setError('')
    try {
      await api.login(password)
      await complete()
    } catch (error) {
      setError(error instanceof ApiError && error.status === 401 ? '密码不正确' : message(error))
      setBusy(false)
    }
  }
  return <><Header path="/login" /><main className={styles.login}>
    <Card>
      <h1>登录</h1>
      <p className={styles.muted}>输入密码，进入家庭账本。</p>
      <form className={styles.loginForm} onSubmit={submit}>
        <label>密码<Input required type="password" autoComplete="current-password" name="password" /></label>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <Button disabled={busy} type="submit">{busy ? '登录中…' : '登录'}</Button>
      </form>
    </Card>
  </main></>
}
