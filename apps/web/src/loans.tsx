import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AccountDetail, AccountSummary, Amount, LoanInput, LoanNote, LoanPayee, LoanPaymentView, LoanPreview, LoanPrincipalInput, LoanProposal, LoanView } from '@ledger/shared'
import { api, message } from './api'
import { AreaChart } from './charts'
import { Button, Card, Input, PersonTag, Pill, Table } from './components'
import { LineItem } from './dashboard'
import { Money, money, ReadState, today } from './display'
import { cents, Dialog, field, SaveForm, Select } from './forms'
import { useRefresh } from './hooks'
import { useIsOwner } from './role'
import { Link, useRoute } from './router'
import styles from './styles/ui.module.css'

const longDate = (date: string) => { const [year, month, day] = date.split('-').map(Number); return `${year}年${month}月${day}日` }
const plain = (text: string) => text.replace(/[,，\s¥￥]/g, '')
export const principalHint = '它表示当天结束时的数字：当天还了款，就填还款以后的。'

/** What the debt is, and what net worth does not know about the home. */
export function LoanNotice({ loan }: { loan: LoanNote | null }) {
  if (!loan) return null
  return <p className={styles.note}>负债里有贷款 {money(loan.cents)}，{loan.estimated ? `从 ${longDate(loan.date)}填的剩余本金估算` : `是 ${longDate(loan.date)}填的剩余本金`}。{loan.waiting && '它和已导入的还款还对不上，等账单。'}
    {!loan.home && '房子的价值没有算进净资产。'}</p>
}
export const LoanPills = ({ loan }: { loan: LoanNote }) => <>{loan.estimated && <Pill>估算</Pill>}{loan.waiting && <Pill tone="orange">等账单</Pill>}</>

/** A change across the day on which a loan begins says nothing, so there is none. */
export function Change({ value, rounded }: { value: Amount; rounded?: boolean }) {
  return value.cents === null && value.reasons.includes('loan_not_counted') ? <>不比较，中间开始记房贷</>
    : <Money value={value} signed rounded={rounded} whole={!rounded} notice={false} />
}

/** Checks what was typed. Throws what the page shows. */
export function loanInput(form: FormData, { payments, accounts }: Pick<LoanProposal, 'payments' | 'accounts'>): LoanInput {
  const account = accounts.find(({ id }) => id === field(form, 'account'))
  const principal = plain(field(form, 'principal'))
  const date = field(form, 'date')
  // The account knows its last balance already.
  const known = account?.cents != null && !principal
  if (!known && (!principal || !date)) throw new Error('请填写剩余本金和它的日期。')
  const rate = field(form, 'rate').replace('%', '').trim()
  if (rate && !/^\d{1,2}(\.\d{1,3})?$/.test(rate)) throw new Error('请填写每年的利率，比如 3.6，最多三位小数。')
  return { name: field(form, 'name'), accountId: account?.id ?? null, principalCents: known ? null : cents(principal), date: known ? null : date, rate: rate ? Number(rate) : null,
    payments: payments.filter((_, index) => form.has('payment-' + index)).map(({ payee, cents }) => ({ payee, cents, falling: field(form, `way-${payee} ${cents}`) === 'falling' })) }
}
const ways = [['same', '每月一样'], ['falling', '每月递减']] as const
const looksLikeLoan = ({ name }: LoanPayee) => /贷|按揭/.test(name)

export function LoanForm({ close }: { close: () => void }) {
  const proposal = useQuery({ queryKey: ['loans', 'new'], queryFn: api.loanProposal })
  const [chosen, setChosen] = useState<LoanInput>()
  const [checked, setChecked] = useState<{ input: LoanInput; preview: LoanPreview }>()
  const [account, setAccount] = useState('')
  const [ticks, setTicks] = useState<Record<number, boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <Dialog title="记贷款" close={close} drawer><ReadState query={proposal}>{proposal.data && (() => {
    const { available, accounts, payments } = proposal.data
    if (!available) return <p className={styles.note}>现在用的是以前的算法，它不认识贷款。请先在<Link href="/settings/books">「设置」的「记账核对」</Link>里换回新算法。</p>
    if (checked) return <>
      <p>「{checked.input.name}」从 {longDate(checked.preview.start)}开始记成欠款。还款整笔仍然算支出，页面会另外写出其中多少是还本金。</p>
      <p className={styles.note}>净资产会变少，因为这笔欠款以前没有算。房子的价值不会自动算进来。想算进来，可以新增一个手动账户，名字写「房子」，余额填它值多少钱。</p>
      <Changes preview={checked.preview} />
      <div className={`${styles.actions} ${styles.sectionGap}`}>
        <SaveForm label="开始记这笔贷款" save={() => api.addLoan(checked.input)} done={close} />
        <Button secondary onClick={() => setChecked(undefined)}>返回修改</Button>
      </div>
    </>
    const known = accounts.find(({ id }) => id === account)
    async function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      setError('')
      setBusy(true)
      try {
        const input = loanInput(form, { payments, accounts })
        setChosen(input)
        setChecked({ input, preview: await api.previewLoan(input) })
      } catch (error) { setError(message(error)) }
      finally { setBusy(false) }
    }
    return <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <p className={styles.muted}>房贷、车贷都可以。先看看哪些数字会变，再决定要不要记。</p>
      {accounts.length > 0 && <Select label="已经有账户在记这笔贷款吗" name="account" value={account} empty="没有，新记一笔" onChange={setAccount}
        options={accounts.map(({ id, name, cents }) => ({ id, name: cents === null ? name : `${name} · 欠 ${money(Math.abs(cents))}` }))} />}
      <label>名称<Input key={account} name="name" required maxLength={100} defaultValue={chosen?.name ?? known?.name ?? '房贷'} /></label>
      <label>剩余本金（元）<Input name="principal" inputMode="decimal" autoComplete="off" placeholder={known?.cents != null ? '可以不填，用账户里的余额' : '0.00'} required={known?.cents == null}
        defaultValue={chosen?.principalCents != null ? (chosen.principalCents / 100).toFixed(2) : ''} /></label>
      <label>日期<Input name="date" type="date" max={today()} required={known?.cents == null} defaultValue={chosen?.date ?? today()} /></label>
      <small>在银行应用里查「剩余本金」。{principalHint}</small>
      <label>年利率（%，不知道可以空着）<Input name="rate" inputMode="decimal" autoComplete="off" placeholder="3.6" defaultValue={chosen?.rate ?? ''} /></label>
      <small>填了利率，两次填写之间的剩余本金会自动估算。不填就等下次填剩余本金时再算。</small>
      <fieldset className={styles.choices}><legend>哪些还款是还这笔贷款的</legend>
        {payments.length ? payments.map((payment, index) => {
          const before = chosen?.payments.find(({ payee, cents }) => payee === payment.payee && cents === payment.cents)
          const ticked = ticks[index] ?? (chosen ? before !== undefined : looksLikeLoan(payment))
          const way = `way-${payment.payee} ${payment.cents}`
          return <div key={way}><label className={styles.check}>
            <input type="checkbox" name={'payment-' + index} checked={ticked} onChange={event => setTicks({ ...ticks, [index]: event.target.checked })} />
            <span>{payment.name} · {money(payment.cents)}<small className={styles.detail}>{payment.count} 笔 · 多在每月 {payment.day} 日 · 最近 {longDate(payment.last)}{payment.fallCents !== null && ` · 每月约少 ${money(payment.fallCents)}`}</small></span>
          </label>
          {ticked && <div className={styles.ways} role="radiogroup" aria-label={`${payment.name} ${money(payment.cents)} 每月还多少`}>{ways.map(([id, name]) => <label key={id} className={styles.check}>
            <input type="radio" name={way} value={id} defaultChecked={(before ? before.falling === true : payment.fallCents !== null) === (id === 'falling')} />{name}</label>)}</div>}</div>
        }) : <small>账本里还没有看起来像还贷款的流水。以后导入了，会在待处理里问你。</small>}
        {payments.length > 0 && <small>等额本息是每月一样，等额本金是每月递减。利率变了以后，第一笔会在待处理里问你一次。</small>}
      </fieldset>
      <Button type="submit" disabled={busy}>{busy ? '正在计算…' : '看看哪些数字会变'}</Button>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </form>
  })()}</ReadState></Dialog>
}

/** Every changed figure. Today first, then each month. */
export function Changes({ preview: { changes } }: { preview: LoanPreview }) {
  if (!changes.length) return <p className={styles.note}>没有数字会变。</p>
  const months = [...new Set(changes.map(({ month }) => month))]
  return <>{months.map((month, index) => {
    const own = changes.filter(change => change.month === month)
    const show = (value: number | null) => value === null ? '不比较' : money(value)
    return <details key={month} open={index === 0} className={styles.sectionGap}>
      <summary>{month === null ? '今天' : `${month.slice(0, 4)}年${Number(month.slice(5))}月`} · {own.length} 个数字</summary>
      <Table labels={['数字', '现在', '以后']} className={`${styles.answerTable} ${styles.changeTable}`}>{own.map(({ name, before, after }) => <tr key={name}><td>{name}</td><td>{show(before)}</td><td>{show(after)}</td></tr>)}</Table>
    </details>
  })}</>
}

const states: Record<LoanView['principals'][number]['state'], string> = { first: '从这天开始记', clear: '', waiting: '等账单', question: '对不上，见待处理' }
const kinds: Record<LoanPaymentView['kind'], string> = { instalment: '', principal: '只还本金', outside: '', refund: '退回' }

export function LoanCard({ detail, update, edit }: { detail: AccountDetail; update: () => void; edit: () => void }) {
  const isOwner = useIsOwner()
  const { account } = detail
  const view = useQuery({ queryKey: ['loan', account.id], queryFn: () => api.loan(account.id), enabled: isOwner })
  const { loan } = account
  return <>
    <Card title={<>{account.name}<PersonTag person={account.person} /></>} aside={<div className={styles.actions}>{loan && <LoanPills loan={loan} />}
      {isOwner && <Button secondary onClick={edit}>编辑账户</Button>}</div>}>
      <div className={styles.balanceHead}><div><small>剩余本金</small><div className={styles.hero}>{loan ? <Money value={loan.cents} hero /> : '这时还没开始记'}</div></div>
        {isOwner && <Button onClick={update}>更新剩余本金</Button>}</div>
      {loan && <small>{loan.estimated ? `从 ${longDate(loan.date)}填的数字估算` : `${longDate(loan.date)}填的数字`}</small>}
      {view.data && <LoanStats view={view.data} />}
      <AreaChart label="剩余本金走势" points={detail.series.map(({ month, value }) => ({ label: month, value: value.cents === null ? null : 0 - value.cents }))} />
    </Card>
    {isOwner && <ReadState query={view}>{view.data && <LoanHistory view={view.data} />}</ReadState>}
  </>
}

export function LoanStats({ view }: { view: LoanView }) {
  const since = longDate(view.principals.at(-1)!.date)
  const value = (cents: number | null) => cents === null ? '等账单' : money(cents)
  return <>
    <div className={styles.detailStats}>
      <div><small>已还本金</small><strong>{value(view.repaidCents)}</strong></div>
      <div><small>利息</small><strong>{value(view.interestCents)}</strong></div>
      <div><small>年利率</small><strong>{view.rate === null ? '没填' : view.rate + '%'}</strong></div>
    </div>
    <small>已还本金和利息从 {since}算起{view.estimated && '，含估算'}。</small>
    {view.openCents !== 0 && <p className={styles.note}>剩余本金和已导入的还款差 {money(Math.abs(view.openCents))}。付款账户的账单都导入以后还对不上，会在待处理里问你。</p>}
  </>
}

function LoanHistory({ view }: { view: LoanView }) {
  const [all, setAll] = useState(false)
  const [dialog, setDialog] = useState<'rate' | 'payment' | 'remove' | LoanView['principals'][number]>()
  const payments = all ? view.payments : view.payments.slice(0, 12)
  const close = () => setDialog(undefined)
  return <>
    <Card title="填过的剩余本金">{view.principals.map(item => <div key={item.id} className={styles.loanPayment}><LineItem name={longDate(item.date)} value={money(item.cents)}
      detail={[states[item.state], item.interestCents !== null && `这段时间的利息 ${money(item.interestCents)}`, item.correctionCents !== 0 && item.state === 'clear' && `比估算${item.correctionCents > 0 ? '少' : '多'}欠 ${money(Math.abs(item.correctionCents))}`].filter(Boolean).join(' · ')} /><Button secondary onClick={() => setDialog(item)} aria-label={`修改 ${longDate(item.date)}的剩余本金`}>修改</Button></div>)}</Card>
    <Card title="还款" aside={<Button secondary onClick={() => setDialog('payment')}>补记账本以外的还款</Button>}>
      {!view.payments.length && <p className={styles.note}>从开始记的那天起，还没有还款。</p>}
      {payments.map(item => <div key={item.id} className={styles.loanPayment}><LineItem name={item.name || '还款'} value={money(item.cents)}
        detail={[longDate(item.date), kinds[item.kind], item.repaidCents === null ? '本金和利息等下次填剩余本金后才知道' : item.kind !== 'principal' && `本金 ${money(item.repaidCents)} · 利息 ${money(item.interestCents)}`].filter(Boolean).join(' · ')} />
        {item.kind === 'outside' && <SaveForm label="删除" secondary save={() => api.removeLoanPayment(view.id, item.id)} />}</div>)}
      {view.payments.length > payments.length && <Button secondary onClick={() => setAll(true)}>全部 {view.payments.length} 笔</Button>}
    </Card>
    <Card title="设置">
      <p className={styles.muted}>{view.payees.length ? <>每月自动算作还款的：{view.payees.map(({ payee, cents, falling }) => falling ? `${payee}，每月递减，最近一笔 ${money(cents)}` : `${payee} ${money(cents)}`).join('、')}。其他像还贷款的流水会在待处理里问你。</> : '还没有自动算作还款的流水。像还贷款的流水会在待处理里问你。'}</p>
      <div className={`${styles.actions} ${styles.sectionGap}`}><Button secondary onClick={() => setDialog('rate')}>{view.rate === null ? '填年利率' : '利率变了'}</Button><Button secondary onClick={() => setDialog('remove')}>不再记这笔贷款</Button></div>
    </Card>
    {dialog === 'rate' && <Dialog title="年利率" close={close}><SaveForm done={close} save={form => api.setLoanRate(view.id, { rate: Number(field(form, 'rate').replace('%', '')), from: field(form, 'from') || today() })}>
      <label>年利率（%）<Input name="rate" inputMode="decimal" autoComplete="off" required placeholder="3.6" /></label>
      {view.rate !== null && <label>从哪天开始<Input name="from" type="date" max={today()} required defaultValue={today()} /></label>}
    </SaveForm></Dialog>}
    {dialog === 'payment' && <Dialog title="补记账本以外的还款" close={close}><SaveForm done={close} save={form => api.addLoanPayment(view.id, { date: field(form, 'date'), cents: cents(plain(field(form, 'amount'))) })}>
      <p className={styles.muted}>比如公积金直接还的那部分。它会减少剩余本金，不算支出。</p>
      <label>金额（元）<Input name="amount" inputMode="decimal" autoComplete="off" required /></label>
      <label>日期<Input name="date" type="date" max={today()} required defaultValue={today()} /></label>
    </SaveForm></Dialog>}
    {dialog === 'remove' && <RemoveLoan view={view} close={close} />}
    {typeof dialog === 'object' && <PrincipalDialog view={view} principal={dialog} close={close} />}
  </>
}

type Correction = { input: LoanPrincipalInput | null; preview: LoanPreview }
/** Corrects or deletes what was typed, after showing every figure that changes. */
export function PrincipalDialog({ view, principal, close, start }: { view: LoanView; principal: LoanView['principals'][number]; close: () => void; start?: Correction }) {
  const [typed, setTyped] = useState<LoanPrincipalInput>(principal)
  const [checked, setChecked] = useState(start)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function check(read: () => LoanPrincipalInput | null) {
    setError('')
    setBusy(true)
    try {
      const input = read()
      if (input) setTyped(input)
      setChecked({ input, preview: await api.previewLoanPrincipal(view.id, principal.id, input) })
    } catch (error) { setError(message(error)) }
    finally { setBusy(false) }
  }
  const was = `${longDate(principal.date)}的 ${money(principal.cents)}`
  return <Dialog title="修改剩余本金" close={close} drawer>{checked ? <>
    <p>{checked.input ? `${was} 改成 ${longDate(checked.input.date)}的 ${money(checked.input.cents)}。` : `删除 ${was}。就像没有填过它一样。`}</p>
    <Changes preview={checked.preview} />
    <div className={`${styles.actions} ${styles.sectionGap}`}>
      <SaveForm label={checked.input ? '保存' : '删除'} save={() => checked.input ? api.setLoanPrincipal(view.id, principal.id, checked.input) : api.removeLoanPrincipal(view.id, principal.id)} done={close} />
      <Button secondary onClick={() => setChecked(undefined)}>返回修改</Button>
    </div>
  </> : <form className={styles.form} aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void check(() => ({ date: field(form, 'date'), cents: cents(plain(field(form, 'principal'))) }))
  }}>
    <p className={styles.muted}>日期或数字填错了，在这里改。{principalHint}</p>
    <label>剩余本金（元）<Input name="principal" inputMode="decimal" autoComplete="off" required defaultValue={(typed.cents / 100).toFixed(2)} /></label>
    <label>日期<Input name="date" type="date" max={today()} required defaultValue={typed.date} /></label>
    <div className={styles.actions}><Button type="submit" disabled={busy}>{busy ? '正在计算…' : '看看哪些数字会变'}</Button>
      {view.principals.length > 1 && <Button type="button" secondary disabled={busy} onClick={() => void check(() => null)}>删除这个数字</Button>}</div>
    {view.principals.length === 1 && <small>只填过这一个，所以不能删除。不想再记的话，请用「不再记这笔贷款」。</small>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </form>}</Dialog>
}

function RemoveLoan({ view, close }: { view: LoanView; close: () => void }) {
  // Under a key of its own, because the loan is gone when everything is read again.
  const preview = useQuery({ queryKey: ['loan-removal', view.id], queryFn: () => api.previewLoanRemoval(view.id), gcTime: 0, retry: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = useRefresh()
  const { navigate } = useRoute()
  async function remove() {
    setBusy(true)
    try {
      await api.removeLoan(view.id)
      close()
      // An account that only the loan made is gone.
      if (!view.converted) navigate('/accounts', true)
      await refresh()
    }
    catch (error) { setError(message(error)); setBusy(false) }
  }
  return <Dialog title="不再记这笔贷款" close={close} drawer>
    <p>{view.converted ? '这个账户会变回原来的样子，填过的余额都留着。利率、还款的选择和补记的还款会删除。' : '剩余本金、利率、还款的选择和补记的还款都会删除。流水不受影响。'}</p>
    <ReadState query={preview}>{preview.data && <><Changes preview={preview.data} /><div className={`${styles.actions} ${styles.sectionGap}`}><Button disabled={busy} onClick={() => void remove()}>{busy ? '正在删除…' : '不再记'}</Button></div></>}</ReadState>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </Dialog>
}

export const isLoan = (account: Pick<AccountSummary, 'group'>) => account.group === 'loan'
