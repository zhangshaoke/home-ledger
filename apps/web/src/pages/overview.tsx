import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { BridgePart, Overview, Period, UpcomingItem } from '@ledger/shared'
import { api } from '../api'
import { AreaChart, asPoints, PaceChart, RateChart, StackedBar } from '../charts'
import { AdviceCard } from './advice'
import { Button, Card, PageHeader, Pill, Segmented } from '../components'
import { LineItem, Metric } from '../dashboard'
import { MissingBalancesLine } from '../balance'
import { AmountNotice, dateRange, MissingBalances, Money, money, monthLabel, MonthInput, percent, ReadState, shortDate, useMonth, wholeYuan } from '../display'
import { accountGroups, Dialog, RecurringForm } from '../forms'
import { Change, LoanNotice } from '../loans'
import { useIsOwner } from '../role'
import { Link, useSearch } from '../router'
import { EntryAmount, entryAccounts } from '../transaction-row'
import styles from '../styles/ui.module.css'

const periodOptions = [{ label: '月', value: 'month' }, { label: '季', value: 'quarter' }, { label: '年', value: 'year' }] as const
const rangeOptions = [{ label: '3个月', value: '3' }, { label: '1年', value: '12' }, { label: '全部', value: 'all' }] as const
const allocationColors = ['var(--orange)', 'var(--orange-2)', 'var(--orange-3)', 'var(--orange-4)']

export function OverviewPage() {
  const isOwner = useIsOwner()
  const monthInput = useMonth()
  const { month } = monthInput
  const { params, update } = useSearch()
  const period = periodOptions.find(item => item.value === params.get('period'))?.value ?? 'month'
  const range = rangeOptions.find(item => item.value === params.get('range'))?.value ?? '12'
  const [recurring, setRecurring] = useState(false)
  const overview = useQuery({ queryKey: ['overview', period, month], queryFn: () => api.overview(period, month) })
  const data = overview.data
  const visibleGroups = data?.accountGroups.filter(group => group.detail) ?? []
  const missing = data?.accountGroups.flatMap(group => group.missingBalances) ?? []
  const title = period === 'month' ? `${Number(month.slice(5))}月概览` : period === 'quarter'
    ? `${month.slice(0, 4)} 年第 ${Math.ceil(Number(month.slice(5)) / 3)} 季度概览` : `${month.slice(0, 4)} 年概览`
  return <MissingBalances.Provider value={missing}><main className={styles.page}>
    <PageHeader title={title} description={data ? `${dateRange(data.from, data.to)} · 家庭收支与资产` : '家庭收支与资产'} action={<div className={styles.actions}>
      {!!data?.inboxCount && <Link href="/import"><Pill tone="orange">{data.inboxCount} 项待处理</Pill></Link>}
      <MonthInput {...monthInput} />
      <Segmented<Period> label="统计周期" items={[...periodOptions]} value={period} change={value => update({ period: value })} />
    </div>} />
    <ReadState query={overview}>{data && (data.accountCount === 0 && !data.lastImportAt && data.transactionCount === 0
      ? !isOwner ? <Card title="净资产"><p className={styles.note}>暂无数据。</p></Card> : <Card title="开始记账"><p className={styles.note}>导入第一份账单，或新增账户并录入余额。</p>
        <div className={styles.actions}><Link className={styles.button} href="/import">导入账单</Link><Link href="/accounts">管理账户</Link>
          <Link href="/settings">设置</Link>
          <Button secondary onClick={() => setRecurring(true)}>周期扣款</Button></div>
      </Card> : <>
      {isOwner && <MissingBalancesLine count={missing.length} />}
      <Card title="净资产" aside={<Segmented label="净资产趋势范围" items={[...rangeOptions]} value={range} change={value => update({ range: value })} />}>
        <div className={styles.heroGrid}>
          <div>
            <div className={styles.hero}><Money value={data.netWorth.total} hero notice={false} /></div>
            {data.netWorth.change.cents != null && <p><Pill tone={percent(data.netWorth.changeRate) === '0.0%' || data.netWorth.changeRate == null ? 'neutral' : 'blue'}>
              <Money value={data.netWorth.change} signed whole notice={false} />
              {data.netWorth.changeRate != null && <> · {percent(data.netWorth.changeRate, true)}</>}
            </Pill></p>}
            <small className={styles.amountHint}><span>年初至今</span><Change value={data.netWorth.yearChange} /></small>
            <AmountNotice values={[data.netWorth.total, data.netWorth.change, data.netWorth.yearChange, data.netWorth.assets, data.netWorth.liabilities, ...bridgeLines(data.netWorth.bridge).map(line => line.value)]} />
            <div className={styles.heroStats}>
              <div><small>资产</small><strong><Money value={data.netWorth.assets} whole notice={false} /></strong></div>
              <div><small>负债</small><strong><Money value={data.netWorth.liabilities} whole notice={false} /></strong></div>
            </div>
            <LoanNotice loan={data.netWorth.loan} />
            <Composition data={data.netWorth} />
          </div>
          <AreaChart label="净资产趋势" lastCallout points={asPoints(range === 'all' ? data.netWorth.series : data.netWorth.series.slice(-Number(range)))} />
        </div>
        <details className={styles.sectionGap}><summary>净资产变动明细</summary>
          {bridgeLines(data.netWorth.bridge).map(({ name, value }) => <LineItem key={name} name={name} value={<Money value={value} notice={false} />} />)}
        </details>
      </Card>
      <div className={styles.metrics}>
        <Metric label="收入" kpi={data.income} hint={`含报销 ${wholeYuan(data.income.reimbursementCents)}`} />
        <Metric label="支出" kpi={data.expense} tone="orange" hint={`${data.expense.count} 笔 · 日均 ${wholeYuan(data.expense.dailyAverageCents)}${repaidText(data.expense.repaid)}`} />
        <Metric label="结余" kpi={data.surplus} tone="ink" hintValue={data.surplus.yearToDate} hint={<span className={styles.amountHint}><span>年初至今</span><Money value={data.surplus.yearToDate} rounded notice={false} /></span>} />
        <Metric label="投资收益" kpi={data.investmentReturn} signed hintValue={data.investmentReturn.marketValue} hint={<span className={styles.amountHint}><span>持仓市值</span><Money value={data.investmentReturn.marketValue} rounded notice={false} /></span>} />
      </div>
      {isOwner && <AdviceCard />}
      <div className={isOwner ? `${styles.overviewGrid} ${styles.sectionGap}` : styles.overviewGrid}>
        <Card title="本期收入去哪了" aside={<Link href={`/transactions/categories?month=${month}`}>查看分类</Link>}>
          <Allocation data={data} />
        </Card>
        <Card title="储蓄率" aside={isOwner && <Link href="/settings/goal">修改目标</Link>}>
          <div className={`${styles.hero} ${styles.gain}`}>{percent(data.savings.rate)}</div>
          <small>目标 {percent(data.savings.target)} · {data.savings.aboveTargetCents == null ? '有收入后可比较储蓄目标' : data.savings.aboveTargetCents < 0 ? '比目标少存' : '比目标多存'}
            {data.savings.aboveTargetCents != null && <> <Money value={Math.abs(data.savings.aboveTargetCents)} whole /></>}</small>
          <div role="img" aria-label={`储蓄率 ${percent(data.savings.rate)}，目标 ${percent(data.savings.target)}`} className={styles.progress}>
            <div style={{ width: Math.max(0, Math.min(100, (data.savings.rate ?? 0) * 100)) + '%' }} />
            <i style={{ left: Math.max(0, Math.min(100, data.savings.target * 100)) + '%' }} />
          </div>
          {data.savings.averageRate != null && <small>近 {data.savings.series.filter(point => point.rate != null).length} 个月平均 {percent(data.savings.averageRate)} · {data.savings.monthsMet} 个月达标</small>}
          <RateChart data={data.savings.series} target={data.savings.target} />
        </Card>
        <Card title="支出节奏"><PaceChart data={data.pace} from={data.from} period={period} /></Card>
        <Card title="即将到期" aside={<div className={styles.actions}><Link href="/utilities">生活缴费</Link>{isOwner && <Button secondary onClick={() => setRecurring(true)}>周期扣款</Button>}</div>}>
          {!data.upcoming.length && <p className={styles.note}>{isOwner ? '未来 14 天没有待处理的扣款或提醒。' : '未来 14 天没有扣款。'}</p>}
          {data.upcoming.map(item => <div key={item.id} className={styles.upcoming}>
            <time className={styles.dateTile} dateTime={item.date}><strong>{item.date.slice(8, 10)}</strong><small>{monthLabel(item.date)}</small></time>
            <div><strong>{item.title}</strong><small className={styles.detail}>{item.detail}</small></div>
            <div className={styles.nowrap}><UpcomingAmount item={item} /></div>
          </div>)}
        </Card>
      </div>
      <div className={styles.overviewGridReverse}>
        <Card title="账户" aside={<Link href="/accounts">{data.accountCount} 个账户</Link>}>
          {!visibleGroups.length && <p className={styles.note}>暂无账户。</p>}
          {visibleGroups.map(group => <div className={styles.accountOverviewGroup} key={group.group}>
            <LineItem name={accountGroups[group.group]} detail={group.detail} value={group.missingBalances.length > 0 && group.missingBalances.length === group.accountCount
              ? '未填余额' : <Money value={group.total} whole notice={false} />} />
            {!data.netWorth.total.partial && !group.total.partial && group.share != null && <div className={styles.progress} role="img" aria-label={`${accountGroups[group.group]}占净资产 ${percent(group.share)}`}>
              <div style={{ width: Math.min(100, Math.abs(group.share * 100)) + '%',
                background: group.group === 'credit' || group.group === 'loan' ? 'var(--orange)' : group.group === 'invest' ? 'var(--blue)' : 'var(--ink)' }} />
            </div>}
          </div>)}
          <AmountNotice values={visibleGroups.map(group => group.total)} />
        </Card>
        <Card title="最近流水" aside={<Link href={`/transactions?month=${month}`}>全部 {data.transactionCount} 笔</Link>}>
          {!data.recent.length && <p className={styles.note}>暂无流水。</p>}
          {data.recent.slice(0, 5).map(row => <LineItem key={row.id} name={row.counterparty || row.description} detail={[row.categoryName ?? row.category, row.categorySource === 'ai' ? 'AI 分类' : null, entryAccounts(row)].filter(Boolean).join(' · ')}
            aside={<time className={styles.nowrap} dateTime={row.effectiveAt}>{shortDate(row.effectiveAt)}</time>} value={<EntryAmount entry={row} />} />)}
        </Card>
      </div>
    </>)}</ReadState>
    {recurring && <RecurringDialog close={() => setRecurring(false)} />}
  </main></MissingBalances.Provider>
}

/** The whole instalment is spending. This says how much of it paid back a loan. */
export const repaidText = (repaid: Overview['expense']['repaid']) => !repaid ? '' : repaid.cents === null ? ' · 其中还本金等下次填剩余本金后才知道' : ` · 其中还本金${repaid.estimated ? '约 ' : ' '}${wholeYuan(repaid.cents)}`

const partNames: Record<BridgePart, string> = {
  timing: '跨期入账', unknown_account: '付款账户不明', by_hand: '手动账户的流水', not_yet: '还没到日子的转账', loan_repaid: '还本金', loan_start: '开始记房贷', loan_open: '贷款等账单', open: '未平',
}
export function bridgeLines({ opening, income, expense, investmentReturn, adjustments, unrecorded, named, unexplained, closing }: Overview['netWorth']['bridge']) {
  return [
    { name: '期初净资产', value: opening }, { name: '收入', value: income }, { name: '支出', value: expense }, { name: '投资收益', value: investmentReturn },
    { name: '其他调整', value: adjustments }, { name: '未记录账户往来', value: unrecorded },
    ...named.map(({ key, value }) => ({ name: partNames[key], value })),
    // The names explain it all, unless a value is missing.
    ...(named.length && unexplained.cents === 0 ? [] : [{ name: '未解释差额', value: unexplained }]),
    { name: '期末净资产', value: closing },
  ]
}

function Composition({ data }: { data: Overview['netWorth'] }) {
  const items = [
    { name: '现金', value: data.cash.cents, color: 'var(--ink)' },
    { name: '投资', value: data.investments.cents, color: 'var(--blue)' },
  ]
  const known = data.cash.cents != null && data.investments.cents != null
  const total = known ? data.cash.cents! + data.investments.cents! : 0
  return <>{!data.total.partial && <StackedBar label="净资产构成" items={items} compact />}
    <div className={styles.compositionLegend}>{items.map(item => <small key={item.name}>
      <i className={styles.swatch} style={{ background: item.color }} />{item.name}
      {' '}{!data.total.partial && total > 0 && item.value != null ? Math.round(item.value * 100 / total) + '%' : money(item.value)}
    </small>)}</div></>
}

function Allocation({ data }: { data: Overview }) {
  const nameOf = (row: Overview['allocation'][number]) => row.key === 'other' ? '其他支出' : row.key === 'saved' ? '存下' : row.name
  const spent = data.allocation.filter(row => row.key !== 'saved')
  const saved = data.allocation.find(row => row.key === 'saved')
  const spendRate = spent.length && spent.every(row => row.rate != null) ? spent.reduce((sum, row) => sum + row.rate!, 0) : null
  const periodName = data.period === 'month' ? '上月' : data.period === 'quarter' ? '上季度' : '上年'
  return <>
    <p className={styles.allocationSubtitle}>收入 <Money value={data.income.value} whole /> · 括号为较{periodName}变化</p>
    <div className={styles.allocationTotals}><small>花掉 {percent(spendRate)}</small><small className={styles.gain}>存下 {percent(saved?.rate ?? null)}</small></div>
    <StackedBar label="收入分配" items={data.allocation.map((row, i) => ({ name: nameOf(row), value: row.cents,
      color: row.key === 'saved' ? 'var(--blue)' : allocationColors[i % 4]! }))} />
    {data.allocation.map((row, i) => <div key={row.key} className={`${styles.allocationRow} ${row.key === 'saved' ? styles.gain : ''}`}>
      <strong><i className={styles.swatch} style={{ background: row.key === 'saved' ? 'var(--blue)' : allocationColors[i % 4] }} />{nameOf(row)}</strong>
      <Money value={row.cents} whole />
      <small className={styles.nowrap}>{percent(row.rate)}</small>
      <small className={styles.nowrap}>{row.changeRate == null ? '待补充' : '(' + percent(row.changeRate, true) + ')'}</small>
    </div>)}
  </>
}

function UpcomingAmount({ item }: { item: UpcomingItem }) {
  if (item.kind === 'reminder') return <Pill>提醒</Pill>
  if (item.cnyCents != null) return <>{item.approximate && '约 '}<Money value={item.cnyCents} tone={item.kind === 'recurring' || item.kind === 'expected' ? 'ink' : undefined} /></>
  return item.originalCents == null ? '待补充' : <Money value={Math.abs(item.originalCents)} currency={item.originalCurrency ?? undefined} />
}

function RecurringDialog({ close }: { close: () => void }) {
  const recurring = useQuery({ queryKey: ['recurring'], queryFn: api.recurring })
  const [edit, setEdit] = useState<NonNullable<typeof recurring.data>[number] | 'new'>()
  return <Dialog title="周期扣款" close={close}>
    <Button secondary onClick={() => setEdit('new')}>新增周期扣款</Button>
    <ReadState query={recurring} empty={recurring.data?.length === 0 ? '暂无周期扣款。' : undefined}>
      {recurring.data?.map(row => <article className={styles.batch} key={row.id}>
        <LineItem name={row.name} detail={row.nextDate} value={money(row.amountCents, row.currency)} />
        <Button secondary onClick={() => setEdit(row)}>编辑</Button>
      </article>)}
    </ReadState>
    {edit && <RecurringForm recurring={edit === 'new' ? undefined : edit} close={() => setEdit(undefined)} />}
  </Dialog>
}
