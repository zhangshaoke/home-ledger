import { useRef, useState, type FormEvent } from 'react'
import { accountLabel, type AccountSummary, type Amount, type SnapshotInput, type SnapshotResult } from '@ledger/shared'
import { api, message } from './api'
import { Button, Card, Input, PersonTag } from './components'
import { Money, money, thisMinute, today } from './display'
import { cents, Dialog, field, SaveForm } from './forms'
import { useRefresh } from './hooks'
import { principalHint } from './loans'
import { Link } from './router'
import styles from './styles/ui.module.css'

export const isMissingBalance = (account: AccountSummary) => account.group !== 'invest' && account.balanceSince === null

/** Everyone in the books has one of their own: alipay-balance, alipay-balance:2. */
export const isAlipayWallet = (id: string) => /^alipay-balance(?::\d+)?$/.test(id)

const startsAfter = (account: AccountSummary, month: string) => account.balanceSince !== null && account.balanceSince.slice(0, 7) > month
/** Whether imported rows tell what the account held before its first balance. Foreign accounts then only have a sum of rows. */
export const hasEarlier = (account: AccountSummary, value: Amount) => account.currency === 'CNY' && value.cents !== null
export const isUnchecked = (account: AccountSummary, month: string) =>
  Boolean(account.toVerify) && !isMissingBalance(account) && !startsAfter(account, month)

export function BalanceValue({ account, month, hero }: { account: AccountSummary; month: string; hero?: boolean }) {
  if (isMissingBalance(account)) return <>未填余额</>
  if (startsAfter(account, month) && !hasEarlier(account, account.balance)) return <>无当月余额</>
  return <Money value={account.balance} currency={account.currency} hero={hero} notice={false} />
}

export function MissingBalancesLine({ count }: { count: number }) {
  return count > 0 ? <p className={`${styles.note} ${styles.missingLine}`}>还有 {count} 个账户没填余额。<Link href="/accounts">去「账户」填写</Link></p> : null
}

const balanceLabel = (account: AccountSummary) => ({ credit: '当前欠款', loan: '剩余本金' }[account.group as string] ?? '当前余额')
  + `（${account.currency === 'CNY' ? '元' : account.currency}）`

/** A debt is entered as a positive number and stored as a negative balance. */
export function balanceInput(account: AccountSummary, text: string, date = today(), now = new Date()): SnapshotInput {
  const value = cents(text.replace(/[,，\s¥￥]/g, ''), true)
  const minute = thisMinute(now)
  return {
    // Wallet rows have exact times, so later payments of today still count. Card rows often have only a date.
    date: account.group === 'platform' && date === minute.slice(0, 10) ? minute : date,
    balanceCents: ['credit', 'loan'].includes(account.group) ? 0 - value : value,
  }
}

/** Saves each filled line on its own. Returns the number saved and the error of each failed account. */
export async function saveBalances(accounts: AccountSummary[], text: (id: string) => string,
  post: (id: string, input: SnapshotInput) => Promise<SnapshotResult> = api.snapshot) {
  const errors: Record<string, string> = {}
  let saved = 0
  for (const account of accounts) {
    const value = text(account.id).trim()
    if (!value) continue
    try {
      await post(account.id, balanceInput(account, value))
      saved++
    } catch (error) { errors[account.id] = message(error) }
  }
  return { saved, errors }
}

export function BalanceCard({ accounts }: { accounts: AccountSummary[] }) {
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useRefresh()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setStatus('')
    try {
      const result = await saveBalances(accounts, id => field(form, id))
      const failed = Object.keys(result.errors).length
      setErrors(result.errors)
      if (result.saved) await refresh()
      setStatus([result.saved && `已保存 ${result.saved} 个账户的余额。`, failed && `${failed} 个没有保存。`].filter(Boolean).join('') || '请至少填写一个账户。')
    } finally { setBusy(false) }
  }
  const note = status && <p role="status" className={styles.muted}>{status}</p>
  if (!accounts.length) return note || null
  return <Card title="填写当前余额">
    <p className={styles.muted}>填写应用里现在显示的数字。信用卡填欠款，直接填正数。不确定的可以先空着。</p>
    <form className={styles.form} onSubmit={submit} aria-busy={busy} noValidate>
      <div className={styles.balanceRows}>{accounts.map(account => {
        const id = 'balance-' + account.id
        const error = errors[account.id]
        return <div key={account.id} className={styles.balanceRow}>
          <label htmlFor={id}><span><strong>{account.name}</strong>{account.last4 && <small> · {account.last4}</small>}<PersonTag person={account.person} /></span>
            <small className={styles.detail}>{balanceLabel(account)}</small></label>
          <Input id={id} name={account.id} inputMode="decimal" autoComplete="off" placeholder="0.00" readOnly={busy}
            aria-invalid={Boolean(error)} aria-describedby={error ? id + '-error' : undefined} />
          {error && <p id={id + '-error'} role="alert" className={styles.error}>没有保存：{error}</p>}
        </div>
      })}</div>
      <Button type="submit" disabled={busy}>{busy ? '保存中…' : '保存'}</Button>
      {note}
    </form>
  </Card>
}

export function BalanceDialog({ account, close }: { account: AccountSummary; close: () => void }) {
  const result = useRef<SnapshotResult>()
  const [difference, setDifference] = useState<number>()
  return <Dialog title={`${account.group === 'loan' ? '更新剩余本金' : '更新余额'} · ${accountLabel(account)}`} close={close}>{difference
    ? <p role="status">余额已保存，和账面相差 {money(Math.abs(difference), account.currency)}。<Link href="/import">在「导入」的待处理事项中核对</Link></p>
    : <SaveForm save={async form => { result.current = await api.snapshot(account.id, balanceInput(account, field(form, 'balance'), field(form, 'date'))) }}
      done={() => {
        const gap = result.current?.differenceCents
        if (gap && account.mode !== 'manual') setDifference(gap)
        else close()
      }}>
      {account.group === 'loan' ? <p className={styles.muted}>填写银行应用里显示的剩余本金，直接填正数。{principalHint}忘了的日子可以以后补填，填更早的日子会从那天开始记。</p> : <p className={styles.muted}>{account.group === 'credit' ? '填写信用卡应用里现在显示的欠款，直接填正数。'
        : isAlipayWallet(account.id) ? '填写余额宝现在显示的金额。' : '填写银行或支付应用里现在显示的余额。'}和账面不同时，差额会列入待处理事项。</p>}
      <label>{balanceLabel(account)}<Input name="balance" inputMode="decimal" autoComplete="off" required /></label>
      <label>日期<Input name="date" type="date" required max={today()} defaultValue={today()} /></label>
    </SaveForm>}</Dialog>
}
