import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountLabel, type AccountGroupKey, type AccountMode, type AccountSummary, type CategoryNode, type PersonId, type Recurring, type Rule, type RuleInput, type SecurityType, type TradeInput, type TransactionView, type VisibleHolding } from '@ledger/shared'
import { api, message } from './api'
import { Button, Input } from './components'
import { money, today } from './display'
import { useRefresh, useTransactions } from './hooks'
import styles from './styles/ui.module.css'

export function Dialog({ title, close, children, drawer = false }: {
  title: string; close: () => void; children: ReactNode; drawer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    const previous = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
      else {
        const heading = document.querySelector<HTMLElement>('main h1')
        if (heading) {
          heading.tabIndex = -1
          heading.focus()
        }
      }
    }
  }, [])
  return <dialog ref={ref} className={drawer ? styles.drawer : styles.dialog} aria-labelledby={titleId}
    onCancel={e => { e.preventDefault(); close() }}>
    <div className={styles.cardHeader}><h2 id={titleId}>{title}</h2><Button secondary onClick={close}>关闭</Button></div>
    {children}
  </dialog>
}

export function SaveForm({ children, save, done, label = '保存', inline = false, secondary = false, compact = false }: {
  children?: ReactNode; save: (form: FormData) => Promise<unknown>; done?: () => void; label?: string; inline?: boolean; secondary?: boolean; compact?: boolean
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useRefresh()
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    for (const password of e.currentTarget.querySelectorAll<HTMLInputElement>('input[type="password"]')) password.value = ''
    setError('')
    setBusy(true)
    try { await save(form); await refresh(); done?.() }
    catch (error) { setError(message(error)) }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} className={[inline ? styles.inlineForm : styles.form, compact ? styles.compactForm : ''].join(' ')} aria-busy={busy}>
    {children}<Button type="submit" secondary={secondary} disabled={busy}>{busy ? '保存中…' : label}</Button>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </form>
}

export const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim()
export function cents(text: string, signed = false) {
  if (!/^-?\d+(\.\d{1,2})?$/.test(text) || !signed && text.startsWith('-')) throw new Error('请输入有效金额，最多两位小数。')
  const [units, fraction = ''] = text.replace(/^-/, '').split('.')
  const total = Number(BigInt(units!) * 100n + BigInt(fraction.padEnd(2, '0')))
  if (!Number.isSafeInteger(total)) throw new Error('金额超出支持范围。')
  return text.startsWith('-') && total !== 0 ? -total : total
}

export function Select({ label, name, options, value = '', empty, onChange }: {
  onChange?: (value: string) => void; label: string; name: string; options: { id: string; name: string }[]; value?: string; empty?: string
}) {
  return <label>{label}<select name={name} className={styles.input} defaultValue={value} onChange={e => onChange?.(e.target.value)} required={empty === undefined}>
    <option value="" disabled={empty === undefined}>{empty ?? '请选择'}</option>
    {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select></label>
}
export const options = (values: Record<string, string>) => Object.entries(values).map(([id, name]) => ({ id, name }))
export const categoryOptions = (nodes: CategoryNode[]): { id: string; name: string; kind: CategoryNode['kind'] }[] =>
  nodes.flatMap(node => [{ id: node.id, name: node.name, kind: node.kind }, ...categoryOptions(node.children).map(child => ({ ...child, name: node.name + ' / ' + child.name }))])


export function TransactionPicker({ name, label, preferred = [], exclude = [], value, optional, expensesOnly }: {
  name: string; label: string; preferred?: TransactionView[]; exclude?: string[]; value?: string; optional?: boolean; expensesOnly?: boolean
}) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<TransactionView>()
  const result = useTransactions(new URLSearchParams({ q: search, page: String(page) }))
  const available = new Map<string, TransactionView>()
  for (const row of [...preferred, ...(result.data?.entries ?? []), ...(selected ? [selected] : [])]) {
    if (!exclude.includes(row.id) && (!expensesOnly || row.kind === 'expense')) available.set(row.id, row)
  }
  return <div className={styles.form}>
    <label>搜索流水<Input type="search" value={search} maxLength={128} placeholder="商户或说明" onChange={e => {
      setSearch(e.target.value)
      setPage(1)
    }} /></label>
    {result.isPending && <small role="status">正在查找流水…</small>}
    {result.error && <small role="alert">{message(result.error)}</small>}
    <Select name={name} label={label} options={[...available.values()].map(transactionOption)}
      value={value} empty={optional ? '不关联流水' : undefined} onChange={id => setSelected(available.get(id))} />
    {result.data && (page > 1 || result.data.total > result.data.pageSize) && <div className={styles.actions}>
      <Button type="button" secondary disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
      <small>第 {page} 页</small>
      <Button type="button" secondary disabled={page * result.data.pageSize >= result.data.total} onClick={() => setPage(page + 1)}>下一页</Button>
    </div>}
  </div>
}

export const transactionOption = (row: TransactionView) => ({
  id: row.id, name: [row.effectiveAt.slice(0, 10), row.counterparty || row.description, money(row.amountCents, row.currency)].join(' · '),
})

/** The category 还贷款本金. Only the owner chooses it, for a single expense row, so it is not offered for a rule. */
export const loanPrincipal = 'transfer-3'
export const useCategoryOptions = () => useQuery({ queryKey: ['categories'], queryFn: api.categories, select: categoryOptions })
export const useAccountOptions = () => useQuery({ queryKey: ['accounts'], queryFn: () => api.accounts(),
  select: data => data.groups.flatMap(group => group.accounts).map(account => ({ ...account, name: accountLabel(account) })) })

export const accountGroups = { bank: '银行卡', platform: '支付平台', credit: '信用卡', loan: '贷款', invest: '投资' }
export const accountModes = { auto: '自动', semi: '半自动', manual: '手动' }
export function AccountForm({ account, person = '1', close }: { account?: AccountSummary; person?: string; close: () => void }) {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const loan = account?.group === 'loan'
  return <Dialog title={account ? '编辑账户' : '新增账户'} close={close}><SaveForm done={close} save={form =>
    api.saveAccount({ name: field(form, 'name'), institution: field(form, 'institution') || null, last4: field(form, 'last4') || null,
      group: loan ? 'loan' : field(form, 'group') as AccountGroupKey, mode: loan ? 'manual' : field(form, 'mode') as AccountMode, currency: loan ? 'CNY' : field(form, 'currency').toUpperCase(),
      repaymentDay: Number(field(form, 'repaymentDay')) || null, ...(form.has('person') && { personId: Number(field(form, 'person')) as PersonId }) }, account?.id)}>
    <label>名称<Input name="name" required defaultValue={account?.name} maxLength={100} /></label>
    {settings.data && <Select label="谁的账户" name="person" options={settings.data.people.map(({ id, name }) => ({ id: String(id), name }))} value={String(account?.personId ?? person)} />}
    {!loan && <><Select label="账户分组" name="group" options={options(accountGroups).filter(({ id }) => id !== 'loan')} value={account?.group ?? 'bank'} />
    <Select label="更新方式" name="mode" options={options(accountModes)} value={account?.mode ?? 'manual'} />
    {!account && <small>没有账单、自己填余额的账户选「手动」。会导入账单的选「自动」，余额按流水计算。贷款请用「记贷款」。</small>}</>}
    <label>机构<Input name="institution" defaultValue={account?.institution ?? ''} /></label>
    <label>尾号<Input name="last4" inputMode="numeric" pattern="[0-9]{4}" defaultValue={account?.last4 ?? ''} /></label>
    {!loan && <><label>币种<Input name="currency" required pattern="[A-Za-z]{3}" defaultValue={account?.currency ?? 'CNY'} /></label>
    <label>每月还款日（信用卡）<Input type="number" name="repaymentDay" min="1" max="31" defaultValue={account?.repaymentDay ?? ''} /></label></>}
  </SaveForm></Dialog>
}

export function RuleForm({ close, category, rule }: { close: () => void; category?: string; rule?: Rule }) {
  const list = useCategoryOptions()
  return <Dialog title={rule ? '编辑规则' : '新建规则'} close={close}><SaveForm done={close} save={form =>
    api.saveRule({ field: field(form, 'field') as RuleInput['field'], op: field(form, 'op') as RuleInput['op'],
      value: field(form, 'value'), categoryId: field(form, 'category'), priority: Number(field(form, 'priority')) }, rule?.id)}>
    {list.error && <p role="alert">{message(list.error)}</p>}
    <Select label="匹配字段" name="field" options={options({ counterparty: '交易对方', description: '交易说明', channel: '来源', currency: '币种' })} value={rule?.field ?? 'counterparty'} />
    <Select label="匹配方式" name="op" options={options({ contains: '包含', equals: '等于', regex: '正则表达式' })} value={rule?.op ?? 'contains'} />
    <label>匹配内容<Input name="value" required maxLength={128} defaultValue={rule?.value} /></label>
    <Select label="归入分类" name="category" options={list.data?.filter(item => item.id !== loanPrincipal) ?? []} value={rule?.categoryId ?? category} />
    <label>优先级<Input type="number" name="priority" required defaultValue={rule?.priority ?? 0} /></label>
  </SaveForm></Dialog>
}

export const securityTypes = { broad_index: '宽基指数', bond: '债券基金', qdii: 'QDII', mixed: '混合', money: '货币基金', stock: '股票' }
export function HoldingForm({ close }: { close: () => void }) {
  const accounts = useAccountOptions()
  return <Dialog title="新增持仓" close={close}><SaveForm done={close} save={form =>
    api.holding({ accountId: field(form, 'account'), code: field(form, 'code'), name: field(form, 'name'),
      type: field(form, 'type') as SecurityType, openingDate: field(form, 'date'), openingShares: field(form, 'shares'),
      openingCostCents: cents(field(form, 'cost')) })}>
    {accounts.error && <p role="alert">{message(accounts.error)}</p>}
    <Select label="投资账户" name="account" options={accounts.data?.filter(item => item.group === 'invest') ?? []} />
    <Select label="类型" name="type" options={options(securityTypes)} value="broad_index" />
    <label>代码<Input name="code" required /></label><label>名称<Input name="name" required /></label>
    <label>建仓日期<Input name="date" type="date" required defaultValue={today()} /></label>
    <label>期初份额<Input name="shares" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" required /></label>
    <label>期初成本（人民币元）<Input name="cost" inputMode="decimal" required /></label>
  </SaveForm></Dialog>
}

export function SharesForm({ close, holding }: { close: () => void; holding: VisibleHolding }) {
  return <Dialog title={`更新份额 · ${holding.name}`} close={close}><SaveForm done={close} save={form =>
    api.shares(holding.id, { shares: field(form, 'shares'), date: field(form, 'date') })}>
    <label>最新份额<Input name="shares" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" required defaultValue={holding.shares} /></label>
    <label>生效日期<Input name="date" type="date" required defaultValue={today()} /></label>
  </SaveForm></Dialog>
}

export const tradeNames = { opening: '期初持仓', buy: '买入', sell: '卖出', dividend: '现金分红', reinvest: '红利再投', adjustment: '份额调整' }
export function TradeForm({ close, holding }: { close: () => void; holding: VisibleHolding }) {
  const [type, setType] = useState('buy')
  const split = type === 'split'
  return <Dialog title={`录入交易 · ${holding.name}`} close={close}><SaveForm done={close} save={form =>
    api.trade(holding.id, { type: split ? 'reinvest' : type as TradeInput['type'], date: field(form, 'date'),
      shares: field(form, 'shares'), amountCents: split ? 0 : cents(field(form, 'amount')), feeCents: split ? 0 : cents(field(form, 'fee')),
      cashTransactionId: split ? null : field(form, 'cashId') || null })}>
    <Select name="type" label="交易类型" options={[...options(tradeNames).slice(1), { id: 'split', name: '送股 / 拆股' }]} value="buy" onChange={setType} />
    <label>交易日期<Input name="date" type="date" max={today()} required defaultValue={today()} /></label>
    <label>{split ? '新增份额' : '份额（现金分红填 0）'}<Input name="shares" inputMode="decimal" pattern="-?[0-9]+([.][0-9]{1,4})?" required /></label>
    {!split && <><label>金额（人民币元）<Input name="amount" inputMode="decimal" required /></label>
    <label>费用（人民币元）<Input name="fee" inputMode="decimal" defaultValue="0" required /></label>
    <TransactionPicker name="cashId" label="关联资金流水（选填）" optional /></>}
  </SaveForm></Dialog>
}

export function RecurringForm({ close, recurring }: { close: () => void; recurring?: Recurring }) {
  const accounts = useAccountOptions()
  const categories = useCategoryOptions()
  return <Dialog title={recurring ? '编辑周期扣款' : '新增周期扣款'} close={close}><SaveForm done={close} save={form =>
    api.saveRecurring({ name: field(form, 'name'), accountId: field(form, 'account') || null, categoryId: field(form, 'category') || null,
      amountCents: cents(field(form, 'amount')), currency: field(form, 'currency').toUpperCase(),
      nextDate: field(form, 'date'), cycle: field(form, 'cycle') as Recurring['cycle'] }, recurring?.id)}>
    <label>名称<Input name="name" required defaultValue={recurring?.name} /></label>
    <label>账单金额<Input name="amount" inputMode="decimal" required defaultValue={recurring ? (recurring.amountCents / 100).toFixed(2) : ''} /></label>
    <label>币种<Input name="currency" pattern="[A-Za-z]{3}" required defaultValue={recurring?.currency ?? 'CNY'} /></label>
    <Select label="账户" name="account" options={accounts.data ?? []} value={recurring?.accountId ?? ''} empty="不指定" />
    <Select label="分类" name="category" options={categories.data ?? []} value={recurring?.categoryId ?? ''} empty="不指定" />
    <Select label="周期" name="cycle" options={options({ monthly: '每月', yearly: '每年' })} value={recurring?.cycle ?? 'monthly'} />
    <label>下一次扣款日期<Input name="date" type="date" required defaultValue={recurring?.nextDate ?? today()} /></label>
  </SaveForm></Dialog>
}
