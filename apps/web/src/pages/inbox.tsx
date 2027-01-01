import { useQuery } from '@tanstack/react-query'
import type { InboxAction, InboxItem } from '@ledger/shared'
import { api } from '../api'
import { isAlipayWallet, isMissingBalance, MissingBalancesLine } from '../balance'
import { Card, formatDate, Input, Pill } from '../components'
import { money, ReadState } from '../display'
import { cents, field, SaveForm, Select, transactionOption, TransactionPicker, useAccountOptions, useCategoryOptions } from '../forms'
import { transactionReason } from '../transaction-row'
import styles from '../styles/ui.module.css'
import { batchError, passwordForm } from '../password'

const types: Record<InboxItem['type'], string> = {
  password: '等待密码', match: '待确认合并', unresolved: '流水待核对', uncategorized: '待分类',
  balance_gap: '余额差额', foreign_liability: '外币负债', mail_manual: '邮件待手动导入', trade_link: '待关联投资交易', top_up: '该充值了', login: '账单是谁的', card: '账单是哪张卡的', open_entry: '未平', loan_payment: '是不是还贷款', loan_check: '贷款待核对',
}

export function Inbox() {
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: api.inbox, refetchInterval: 5000 })
  const accounts = useAccountOptions()
  return <div className={styles.sectionGap}><MissingBalancesLine count={accounts.data?.filter(isMissingBalance).length ?? 0} /><ReadState query={inbox} title="待处理" empty={inbox.data?.length === 0 ? '没有待处理事项。' : undefined}>
    <Card title="待处理" aside={<Pill tone="orange">{inbox.data?.length ?? 0} 项</Pill>}>
      {inbox.data?.map(item => <article className={styles.batch} key={item.id}>
        <div className={styles.batchHead}><strong>{item.title}</strong><Pill>{types[item.type]}</Pill></div>
        <p className={styles.muted}>{item.type === 'unresolved' ? transactionReason(item.detail) : item.detail}</p>
        {item.transactions.length > 0 && <details className={styles.sectionGap}><summary>查看相关流水</summary>
          <ul>{item.transactions.map(row => <li key={row.id}>{formatDate(row.effectiveAt)} · {row.counterparty || row.description} · {money(row.amountCents, row.currency)}</li>)}</ul>
        </details>}
        {item.type === 'password' && item.batchId
          ? <PasswordAction batchId={item.batchId} filename={item.detail} />
          : item.actions.map((action, index) => <Action key={action.id} item={item} action={action} secondary={index > 0} />)}
      </article>)}
    </Card>
  </ReadState></div>
}

function PasswordAction({ batchId, filename }: { batchId: string; filename: string }) {
  const { label, submit } = passwordForm(filename)
  return <SaveForm inline compact label={submit} save={async form => {
    const password = String(form.get('password') ?? '')
    const result = await api.password(batchId, password)
    if (!['completed', 'waiting_login', 'waiting_card'].includes(result.status)) throw new Error(result.error ? batchError(result.error) : '账单尚未完成导入')
  }}>
    <label>{label}<Input type="password" name="password" autoComplete="off" required maxLength={1024} /></label>
  </SaveForm>
}

function Action({ item, action, secondary }: { item: InboxItem; action: InboxAction; secondary: boolean }) {
  const categories = useCategoryOptions()
  const accounts = useAccountOptions()
  const { input, suggestion } = action
  const query = input === 'category' ? categories : input === 'account' ? accounts : null
  const anchor = action.id.startsWith('confirm:') ? action.id.slice(8) : null
  const transactions = item.transactions.filter(row => row.id !== anchor).map(transactionOption)
  const searchRefund = item.type === 'unresolved' && input === 'transaction'
  const kind = action.id.startsWith('category:') ? action.id.slice(9) : undefined
  const selection = input === 'category' ? categories.data?.filter(category => !kind || category.kind === kind) : input === 'account'
    ? accounts.data?.filter(account => account.group !== 'loan' && (item.transactions[0]?.kind !== 'transfer' || account.id !== item.accountId || isAlipayWallet(account.id))) : transactions
  const form = <SaveForm compact secondary={secondary} inline={input !== 'none'} label={action.label} save={form => {
    const value = field(form, 'value')
    return api.inboxAction(item.id, { action: action.id,
      ...(input !== 'none' ? { value: input === 'cny_amount' ? String(cents(value, true)) : value } : {}) })
  }}>
    {input === 'cny_amount' && <label>人民币金额（元）<Input name="value" defaultValue={suggestion ?? ''} inputMode="decimal" required /></label>}
    {input === 'text' && <label>{item.type === 'card' ? '卡号后四位' : '确认内容'}<Input name="value" defaultValue={suggestion ?? ''} required {...(item.type === 'card' && { inputMode: 'numeric', maxLength: 4 })} /></label>}
    {searchRefund && <TransactionPicker name="value" label="原消费流水" expensesOnly
      value={suggestion ?? undefined} exclude={item.transactions.map(row => row.id)} />}
    {(input === 'account' || input === 'category' || input === 'transaction' && !searchRefund) &&
      <Select label={{ account: '账户', category: '分类', transaction: '流水' }[input]} name="value" options={selection ?? []} value={suggestion ?? ''} />}
  </SaveForm>
  return <div className={styles.actionRow}>{query ? <ReadState query={query}>{form}</ReadState> : form}</div>
}
