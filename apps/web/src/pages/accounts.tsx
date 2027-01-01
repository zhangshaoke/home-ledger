import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountLabel, type AccountsOverview, type AccountSummary } from '@ledger/shared'
import { api } from '../api'
import { AreaChart, asPoints } from '../charts'
import { BalanceCard, BalanceDialog, BalanceValue, hasEarlier, isMissingBalance, isUnchecked } from '../balance'
import { Button, Card, formatDate, PageHeader, PersonTag, Pill, Segmented, Table } from '../components'
import { Metric } from '../dashboard'
import { AmountNotice, MissingBalances, Money, money, MonthInput, ReadState, useMonth } from '../display'
import { AccountForm, accountGroups, accountModes } from '../forms'
import { Change, isLoan, LoanCard, LoanForm, LoanNotice } from '../loans'
import { useIsOwner } from '../role'
import { Link, useSearch } from '../router'
import { AccountEntryRow, accountTransactionColumns } from '../transaction-row'
import styles from '../styles/ui.module.css'

/** Says how net worth follows from the numbers on this page. */
export function NetWorthSum({ onTheWayCents, unfilledCents }: AccountsOverview['netWorth']) {
  const part = (cents: number, name: string) => cents !== 0 && ` ${cents < 0 ? '−' : '+'} ${name} ${money(Math.abs(cents))}`
  return <p className={styles.note}>净资产 = 下面各账户相加{part(onTheWayCents, '在途')}{part(unfilledCents, '没填余额账户的流水')}</p>
}

export function AccountsPage({ selection }: { selection?: string }) {
  const isOwner = useIsOwner()
  const monthInput = useMonth()
  const { month } = monthInput
  const [edit, setEdit] = useState<AccountSummary | 'new'>()
  const [borrowing, setBorrowing] = useState(false)
  const [updating, setUpdating] = useState<AccountSummary>()
  const { params, update } = useSearch()
  const person = params.get('person') ?? ''
  const overview = useQuery({ queryKey: person ? ['accounts', month, person] : ['accounts', month], queryFn: () => api.accounts(month, person),
    // The switch between the people stays in its place while the other accounts load.
    placeholderData: (previous, query) => query?.queryKey[1] === month ? previous : undefined })
  const data = overview.data
  const all = data?.groups.flatMap(group => group.accounts) ?? []
  const missing = all.filter(isMissingBalance)
  const unchecked = all.filter(account => isUnchecked(account, month))
  const id = selection && (!person || all.some(account => account.id === selection)) ? selection : all[0]?.id
  const selected = all.find(account => account.id === id)
  const detail = useQuery({ queryKey: ['account', id, month], queryFn: () => api.account(id!, month), enabled: Boolean(id) })
  const account = detail.data?.account
  const accountMissing = account && isMissingBalance(account)
  const noPrior = account?.balanceSince != null && account.balanceSince.slice(0, 7) >= month && !hasEarlier(account, detail.data!.change)
  return <MissingBalances.Provider value={missing.map(accountLabel)}><main className={styles.page}>
    <PageHeader title="账户" description={data ? [`${all.length} 个账户`, isOwner && missing.length > 0 && `${missing.length} 个没填余额`,
      unchecked.length > 0 && `${unchecked.length} 个待核对`].filter(Boolean).join(' · ') : isOwner ? '管理账户和余额' : '账户和余额'} action={<div className={styles.actions}>
      {data?.people && <Segmented label="谁的账户" items={[{ value: '', label: '全部' }, ...data.people.map(({ id, name }) => ({ value: String(id), label: name }))]} value={person} change={value => update({ person: value })} />}
      <MonthInput {...monthInput} />{isOwner && <><Button secondary onClick={() => setEdit('new')}>新增账户</Button><Button secondary onClick={() => setBorrowing(true)}>记贷款</Button></>}
    </div>} />
    <ReadState query={overview}>{data && (all.length === 0
      ? <Card title="暂无账户">{isOwner && <><p className={styles.note}>新增账户后可录入余额。导入账单也会识别可确认的账户。</p><Link href="/import">导入账单</Link></>}</Card>
      : <>
      {isOwner && <BalanceCard accounts={missing} />}
      <div className={styles.metrics}>
        <Metric label="资产" kpi={data.assets} hint={`${all.length} 个账户`} />
        <Metric label="负债" kpi={data.liabilities} tone="orange" badgeTone={data.liabilities.changeRate != null && data.liabilities.changeRate < 0 ? 'blue' : 'orange'} hint={data.loan ? `含贷款 ${money(data.loan.cents)}` : '信用卡及其他应还款项'} />
        <Metric label="净资产" kpi={data.netWorth} tone="ink" hintValue={data.netWorth.change} hint={<span className={styles.amountHint}><span>本期</span><Change value={data.netWorth.change} rounded /></span>} />
        {isOwner && <Metric label="待核对" value={`${unchecked.length} 个`} badge={missing.length > 0 && <Pill tone="orange">{missing.length} 个没填余额</Pill>}
          hint={unchecked.map(accountLabel).join('、') || (missing.length ? '已填的余额均已核对' : '余额均已核对')} />}
      </div>
      <NetWorthSum {...data.netWorth} />
      <LoanNotice loan={data.loan} />
      <div className={styles.masterGrid}>
        <Card>
          {data.groups.filter(group => group.accounts.length).map(group => <section key={group.group} className={styles.group}>
            <div className={styles.groupHead}><h2>{accountGroups[group.group]}</h2><small>{group.accounts.every(isMissingBalance) ? '未填余额' : <Money value={group.total} whole notice={false} />}</small></div>
            {group.accounts.map(account => <Link aria-current={id === account.id ? 'true' : undefined} className={styles.itemLink}
              key={account.id} href={`/accounts/${encodeURIComponent(account.id)}?month=${month}${person && `&person=${person}`}`}>
              <div><strong>{account.name}</strong>{account.last4 && <small> · {account.last4}</small>}<PersonTag person={account.person} />
                <small className={styles.detail}>{account.loan ? [account.loan.estimated ? '估算' : '按填的剩余本金', account.loan.waiting && '等账单'].filter(Boolean).join(' · ') : account.fundCount === undefined ? accountModes[account.mode] : `${account.fundCount ? `${account.fundCount} 只基金` : '没有持有基金'} · 明细在投资页`}{isUnchecked(account, month) ? ' · 待核对' : ''}</small>
              </div><strong><BalanceValue account={account} month={month} /></strong>
            </Link>)}
          </section>)}
          <AmountNotice values={[...data.groups.map(group => group.total), ...all.map(account => account.balance)]} />
        </Card>
        <div className={styles.stack}><ReadState query={detail}>{detail.data && account && (isLoan(account) ? <LoanCard key={account.id} detail={detail.data} update={() => setUpdating(account)} edit={() => setEdit(account)} /> : <>
          <Card title={<>{account.name + (account.last4 ? ' · ' + account.last4 : '')}<PersonTag person={account.person} /></>} aside={<div className={styles.actions}>
            <Pill tone="blue">{accountModes[account.mode]}{account.mode === 'manual' ? ' · 手动录入余额' : ''}</Pill>
            {!accountMissing && account.updatedAt && <Pill>更新于 {formatDate(account.updatedAt)}</Pill>}
            {isOwner && <Button secondary onClick={() => setEdit(account)}>编辑账户</Button>}</div>}>
            <div className={styles.balanceHead}><div className={styles.hero}><BalanceValue account={account} month={month} hero /></div>
              {isOwner && account.group !== 'invest' && <Button onClick={() => setUpdating(account)}>更新余额</Button>}</div>
            {accountMissing && <p className={styles.muted}>还没有实际余额。图表和流水只按导入的账单计算。</p>}
            <div className={styles.detailStats}>
              <div><small>本月流入</small><strong className={styles.gain}><Money value={detail.data.inflow} currency={account.currency} signed whole notice={false} /></strong></div>
              <div><small>本月流出</small><strong><Money value={detail.data.outflow.cents == null ? null : -Math.abs(detail.data.outflow.cents)} currency={account.currency} whole tone="ink" /></strong></div>
              <div><small>较上月末</small><strong>{noPrior ? '无上月余额' : <Money value={detail.data.change} currency={account.currency} signed whole notice={false} />}</strong></div>
            </div>
            <AmountNotice values={[detail.data.inflow, detail.data.outflow, ...(accountMissing ? [] : [account.balance, noPrior ? null : detail.data.change])]} />
            <AreaChart points={asPoints(detail.data.series)} currency={account.currency} label="账户余额趋势" />
          </Card>
          <Card title="本月流水" aside={<Link href={`/transactions?month=${month}&account=${encodeURIComponent(account.id)}`}>全部 {detail.data.entryCount} 笔</Link>}>
            {detail.data.entries.length ? <Table labels={accountTransactionColumns} className={styles.accountTable}>{detail.data.entries.map(row => <AccountEntryRow key={row.id} entry={row} account={account.id} />)}</Table>
              : <p className={styles.note}>本月暂无流水。</p>}
          </Card>
        </>)}</ReadState></div>
      </div>
    </>)}</ReadState>
    {edit && <AccountForm account={edit === 'new' ? undefined : edit} person={person || undefined} close={() => setEdit(undefined)} />}
    {borrowing && <LoanForm close={() => setBorrowing(false)} />}
    {updating && <BalanceDialog account={updating} close={() => setUpdating(undefined)} />}
    {selected?.group === 'invest' && <p className={styles.sectionGap}><Link href="/investments">{isOwner ? '管理投资持仓' : '查看投资持仓'}</Link></p>}
  </main></MissingBalances.Provider>
}
