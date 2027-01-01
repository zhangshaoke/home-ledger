import { formatMoney, type Amount, type PartialReason } from '@ledger/shared'
import { createContext, Fragment, useContext, type ReactNode } from 'react'
import { Button, Card, Input } from './components'
import { message } from './api'
import { useIsOwner } from './role'
import { Link, useRoute, useSearch } from './router'
import styles from './styles/ui.module.css'

export const partialReasons: Record<PartialReason, string> = {
  unresolved_rows: '在「导入」的待处理事项中核对流水',
  unmatched_candidates: '在「导入」确认可能重复的流水',
  unverified_account: '在「账户」录入或核对实际余额',
  missing_price: '在「投资」查看缺少价格的持仓',
  foreign_liability: '在「导入」为外币负债补填人民币金额',
  foreign_unbilled: '外币交易的人民币金额以月账单为准',
  investments_missing: '在「投资」登记持仓',
  unlinked_trade: '在「投资」为交易关联资金流水',
  loan_not_counted: '未计房贷，那时还没填剩余本金',
  open_entry: '有流水两边不平，见「导入」的待处理事项',
}
export const money = (cents: number | null, currency = 'CNY', signed = false) =>
  cents == null ? '待补充' : formatMoney(cents, currency, signed)
export function wholeYuan(cents: number | null, signed = false) {
  if (cents == null) return '待补充'
  const yuan = Math.round(Math.abs(cents) / 100)
  const sign = yuan === 0 ? '' : cents < 0 ? '−' : signed ? '+' : ''
  return `${sign}¥${yuan.toLocaleString('zh-CN')}`
}
export function percent(rate: number | null, signed = false) {
  if (rate == null) return '待补充'
  const text = (rate * 100).toFixed(1)
  if (Number(text) === 0) return '0.0%'
  return `${signed && rate > 0 ? '+' : ''}${text}%`
}

/** Names of the accounts whose balance was never entered. */
export const MissingBalances = createContext<string[]>([])

function UnverifiedNotice() {
  const missing = useContext(MissingBalances)
  const onAccounts = useRoute().path.startsWith('/accounts')
  if (missing.length && onAccounts) return <>{missing.length} 个账户没填余额，可在页面上方填写</>
  if (missing.length) return <>{missing.join('、')} 没填余额，<Link href="/accounts">在「账户」填写</Link></>
  return <>部分账户没有更早的余额记录，或余额待核对{!onAccounts && <>，<Link href="/accounts">查看「账户」</Link></>}</>
}

export function AmountNotice({ values }: { values: (Amount | number | string | null | undefined)[] }) {
  const isOwner = useIsOwner()
  const partial = values.filter((value): value is Amount => typeof value === 'object' && value !== null && value.partial)
  if (!partial.length) return null
  if (!isOwner) return <small className={styles.partial}>金额暂计，部分数据还不完整。</small>
  const reasons = [...new Set(partial.flatMap(value => value.reasons))]
  return <small className={styles.partial}>{partial.some(value => value.cents !== null) ? '金额暂计。' : ''}
    {reasons.length ? reasons.map(reason => <Fragment key={reason}>{reason === 'unverified_account' ? <UnverifiedNotice /> : partialReasons[reason]}。</Fragment>)
      : '请在「导入」查看待处理事项。'}</small>
}

export function Money({ value, currency, signed, hero = false, whole = false, rounded = false, tone, notice = true }: {
  value: Amount | number | null; currency?: string; signed?: boolean; hero?: boolean; whole?: boolean; rounded?: boolean; tone?: 'neutral' | 'ink' | 'blue'; notice?: boolean
}) {
  const cents = typeof value === 'object' && value !== null ? value.cents : value
  const [units, decimals] = (rounded ? wholeYuan(cents, signed) : money(cents, currency, signed)).split('.')
  return <span className={styles.money}>
    <span className={tone === 'blue' ? styles.gain : tone === 'neutral' ? styles.muted : tone !== 'ink' && cents != null && cents < 0 ? styles.negative : undefined}>{units}
      {decimals && (!whole || decimals !== '00') && (hero ? <small>.{decimals}</small> : '.' + decimals)}</span>
    {notice && <AmountNotice values={[value]} />}
  </span>
}

export const monthLabel = (month: string) => /^\d{4}-\d{2}/.test(month) ? Number(month.slice(5, 7)) + '月' : month
export function dateRange(from: string, to: string) {
  const [startYear, startMonth, startDay] = from.split('-').map(Number)
  const [endYear, endMonth, endDay] = to.split('-').map(Number)
  const end = startYear !== endYear ? `${endYear}年${endMonth}月` : startMonth !== endMonth ? `${endMonth}月` : ''
  return `${startYear}年${startMonth}月${startDay}日至${end}${endDay}日`
}

export const sharesLabel = (shares: string) => shares.replace(/^(-?\d+)(.*)$/, (_, whole: string, rest: string) =>
  BigInt(whole).toLocaleString('zh-CN') + rest)
export const shortDate = (date: string) => date.slice(5, 10)

const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
export const today = () => calendar.format(new Date())
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' })
/** YYYY-MM-DDTHH:mm in Shanghai */
export const thisMinute = (at = new Date()) => calendar.format(at) + 'T' + clock.format(at)
export function useMonth() {
  const { params, update } = useSearch()
  const requested = params.get('month') ?? ''
  return { month: /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) ? requested : today().slice(0, 7), setMonth: (month: string) => update({ month }) }
}
export function MonthInput({ month, setMonth }: ReturnType<typeof useMonth>) {
  return <label>月份<Input type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value) }} /></label>
}

export function ReadState({ query, empty, children, title }: {
  query: { isPending: boolean; error: unknown; refetch: () => unknown }; children: ReactNode; empty?: string; title?: string
}) {
  if (query.isPending) return <Card title={title}><p role="status" className={styles.note}>正在加载…</p></Card>
  if (query.error) return <Card title={title}><p role="alert" className={styles.error}>{message(query.error)}</p>
    <Button secondary onClick={() => void query.refetch()}>重试</Button></Card>
  if (empty) return <Card title={title}><p className={styles.note}>{empty}</p></Card>
  return children
}
