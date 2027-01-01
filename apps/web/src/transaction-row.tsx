import { Fragment, useId, useState, type ReactNode } from 'react'
import { accountLabel, isAdded, type TransactionView } from '@ledger/shared'
import { Money, shortDate } from './display'
import { PersonTag, Pill } from './components'
import { loanPrincipal } from './forms'
import styles from './styles/ui.module.css'

export const transactionColumns = ['日期', '说明', '账户', '类型', '分类', '金额']

const kindNames: Record<string, string> = { income: '收入', expense: '支出', refund: '退款', transfer: '转账', fee: '手续费' }
export const kindName = (kind: string) => kindNames[kind] ?? kind
const reasons: Record<string, string> = {
  unknown_event_type: '交易类型待核对',
  conflicting_export_status: '导出状态冲突',
  conflicting_export_details: '导出明细冲突',
  ambiguous_no_id_repeat: '无单号的重复记录',
  closed_without_capture_evidence: '关闭订单缺少扣款证据',
  unverified_status: '状态待核对',
  unproven_split_funding: '组合付款金额待核对',
  invalid_transfer_evidence: '转账金额或账户待核对',
  unknown_transfer_counterpart: '对方账户待核对',
  outside_account: '对方账户不在账本里',
  paid_by_other: '由别人付款，付款人的账单里还没有这笔',
  unknown_funding_account: '付款账户待核对',
  unknown_direction: '资金方向待核对',
  fund_in_transit: '基金交易暂按成本计入在途资金',
  unconfirmed_daily_row: '月账单里没有这笔，可能已撤销',
  possible_same_payment: '账本里有一笔很像的，可能是同一笔',
  answer_contradicted: '你回答过「是另一笔」，后来的账单看来是同一笔，先按你的回答记',
  account_contradicted: '和另一个账户里的一笔可能是同一笔钱，在「待处理」里等你确认',
  exchange_contradicted: '和你说的换汇可能是同一笔钱，在「待处理」里等你确认',
  loan_contradicted: '和你说的还贷款可能是同一笔钱，在「待处理」里等你确认',
  loan_kept: '你说这笔钱是还贷款，所以不另外记',
  possible_exchange: '同一时间两种币种一出一进，可能是自己换汇',
  foreign_unbilled: '人民币金额以月账单为准',
  unlinked_refund: '退款原单待核对',
}

export const transactionReason = (reason: string) => reasons[reason] ?? reason

export const accountTransactionColumns = ['日期', '说明', '分类', '金额']

export function entryAccounts(entry: TransactionView) {
  return [...new Set(entry.postings.map(posting => accountLabel(posting.account)))].join(entry.kind === 'transfer' ? ' → ' : ' / ')
}

export function EntryAccounts({ entry }: { entry: TransactionView }) {
  // The two people can each have an account of the same name.
  const accounts = new Map(entry.postings.map(({ account }) => [JSON.stringify([account.name, account.person]), account]))
  return accounts.size ? <>{[...accounts].map(([key, { name, person }], i) =>
    <Fragment key={key}>{i > 0 && (entry.kind === 'transfer' ? ' → ' : ' / ')}{name}<PersonTag person={person} /></Fragment>)}</> : <>—</>
}

/** From where to where the money went. Nothing while the figures come from the old sums. */
export const flowText = ({ flow }: TransactionView) => flow && `${flow.from.join('、')} → ${flow.to.join('、')}`

export function EntryAmount({ entry, account }: { entry: TransactionView; account?: string }) {
  const { postings, kind, state, amountCents, currency } = entry
  const legs = account ? postings.filter(leg => leg.accountId === account && leg.currency === currency) : []
  // A move between two pockets of one account, such as 余额 and 余额宝, has no sign.
  const inside = kind === 'transfer' && postings.length > 1 && postings.every(leg => leg.accountId === postings[0]!.accountId)
  const value = inside ? amountCents : legs.length ? legs.reduce((total, leg) => total + leg.amountCents, 0)
    : postings[0]?.amountCents ?? (['expense', 'fee'].includes(kind) ? -amountCents : amountCents)
  const tone = kind === 'transfer' || state !== 'posted' ? 'neutral' : value > 0 ? 'blue' : 'ink'
  return <Money value={value} currency={currency} signed={state === 'posted' && !inside} tone={tone} />
}

/** What the shop itself lists, such as 京东 · 示例旗舰店 · 示例电水壶 · 订单 300000000001. */
const orderText = ({ shop, seller, goods, number }: NonNullable<TransactionView['order']>) =>
  [...new Set([shop, seller, goods])].filter(Boolean).join(' · ') + (number ? ` · 订单 ${number}` : '')

function categoryNote({ categorySource, categoryGuessed }: TransactionView) {
  if (categoryGuessed) return categorySource === 'ai' ? 'AI 猜的' : '猜的'
  return categorySource === 'ai' ? 'AI 分类' : categorySource === 'keyword' ? '按名称分类' : null
}

function EntryCategory({ entry }: { entry: TransactionView }) {
  const { kind, categoryId, categoryName, category } = entry
  return <><Pill tone={kind === 'income' ? 'blue' : 'neutral'}>{kind === 'transfer' && categoryId !== loanPrincipal ? '不计收支' : categoryName ?? category ?? '待分类'}</Pill>
    {categoryNote(entry) && <small className={styles.detail}>{categoryNote(entry)}</small>}</>
}

export function AccountEntryRow({ entry, account }: { entry: TransactionView; account: string }) {
  return <tr>
    <td data-label="日期"><time className={styles.nowrap} dateTime={entry.effectiveAt}>{shortDate(entry.effectiveAt)}</time></td>
    <td data-label="说明"><strong>{entry.counterparty || entry.description || kindNames[entry.kind]}</strong></td>
    <td data-label="分类"><EntryCategory entry={entry} /></td>
    <td data-label="金额" className={styles.amount}><EntryAmount entry={entry} account={account} /></td>
  </tr>
}

export function TransactionRow({ entry, actions, hidden = false }: { entry: TransactionView; actions?: ReactNode; hidden?: boolean }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { effectiveAt, description, counterparty, state, kind, reason, channel } = entry
  const name = counterparty || description || kindNames[kind]
  return <tr className={styles.transactionRow} data-expanded={open}>
    <td data-label="日期" className={styles.transactionDate}><time className={styles.nowrap} dateTime={effectiveAt}>{effectiveAt.slice(0, 10)}</time></td>
    <td data-label="说明" className={styles.transactionName}>
      <button type="button" className={styles.mobileEntry} aria-expanded={open} aria-controls={actions ? id : undefined} onClick={() => setOpen(!open)}>
        <strong>{name}</strong><EntryAmount entry={entry} />
      </button>
      <strong className={styles.desktopEntry}>{name}</strong>
      {entry.flow && flowText(entry) !== entryAccounts(entry) && <small className={`${styles.detail} ${styles.entryFlow}`}>{flowText(entry)}</small>}
      {entry.order ? <small className={`${styles.detail} ${styles.entryExtra}`}>{orderText(entry.order)}</small> : description && description !== counterparty && <small className={`${styles.detail} ${styles.entryExtra}`}>{description}</small>}
    </td>
    <td data-label="账户" className={styles.transactionAccount}><EntryAccounts entry={entry} />
      {(entry.card || entry.method) && <small className={styles.detail}>{[entry.card && `尾号 ${entry.card}`, entry.method].filter(Boolean).join(' · ')}</small>}</td>
    <td data-label="类型" className={`${styles.tags} ${styles.transactionType}`}>
      <Pill tone={kind === 'income' ? 'blue' : 'neutral'}>{kindName(kind)}</Pill>
      {isAdded(entry.id) && <Pill tone="orange">AI 补记</Pill>}
      {entry.mergedCopies.length > 0 && <Pill>已合并</Pill>}
      {state === 'unresolved' && <Pill tone="orange">未计入</Pill>}
      {state === 'voided' && <Pill>未发生</Pill>}
      {reason && <small className={styles.detail}>{reason === 'fund_in_transit' && channel !== 'alipay' ? '基金公司账户不在账本里' : transactionReason(reason)}</small>}
    </td>
    <td data-label="分类" className={styles.transactionCategory}><EntryCategory entry={entry} />
      {hidden && <> <Pill>已隐藏</Pill></>}
      {entry.note && <small className={`${styles.detail} ${styles.entryExtra}`}>{entry.note}</small>}</td>
    <td data-label="金额" className={`${styles.amount} ${styles.transactionAmount}`}><EntryAmount entry={entry} />
      {entry.originalCurrency && entry.originalAmountCents != null && <small className={styles.detail}><Money value={entry.originalAmountCents} currency={entry.originalCurrency} tone="neutral" /></small>}</td>
    {actions && <td id={id} data-label="操作" className={styles.transactionActions}>{actions}</td>}
  </tr>
}
