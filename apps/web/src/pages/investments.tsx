import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountLabel, type Amount, type Investments, type SecurityType, type VisibleHolding } from '@ledger/shared'
import { api } from '../api'
import { StackedBar } from '../charts'
import { Button, Card, formatDate, PageHeader, PersonTag, Pill, Table } from '../components'
import { LineItem, Metric } from '../dashboard'
import { AmountNotice, Money, money, MonthInput, percent, ReadState, sharesLabel, useMonth, wholeYuan } from '../display'
import { Dialog, HoldingForm, SaveForm, securityTypes, SharesForm, TradeForm, tradeNames } from '../forms'
import { useIsOwner } from '../role'
import { Link } from '../router'
import styles from '../styles/ui.module.css'

const allocationColors: Record<SecurityType, string> = {
  broad_index: 'var(--blue)', bond: 'var(--blue-2)', qdii: 'var(--blue-3)',
  mixed: 'var(--blue-4)', money: 'var(--ink)', stock: 'var(--orange)',
}

function FundNotes({ funds: { funds, purchases, waiting, kept } }: { funds: Investments['fundInTransit'] }) {
  if (!purchases && !waiting && !kept.length) return null
  return <div className={styles.note}>
    {purchases > 0 && <p>在途资金包含 {funds} 只基金的 {purchases} 笔买入。公开基金列表里找不到唯一对应的基金，暂按成本计入。</p>}
    {waiting > 0 && <p role="status">{waiting} 笔基金买入正在等待净值，净值公布后自动转入持仓。</p>}
    {kept.length > 0 && <p>{kept.map(name => `「${name}」`).join('')}已由你手动维护，没有自动生成持仓。</p>}
  </div>
}

const waitingForPrice = (holding: VisibleHolding) => !holding.priceDate && !holding.priceIssue && holding.shares !== '0'

export function InvestmentsPage() {
  const isOwner = useIsOwner()
  const monthInput = useMonth()
  const { month } = monthInput
  const [add, setAdd] = useState(false)
  const [holding, setHolding] = useState<VisibleHolding>()
  const dataQuery = useQuery({
    queryKey: ['investments', month], queryFn: () => api.investments(month),
    refetchInterval: ({ state: { data } }) =>
      data && (data.fundInTransit.waiting || [...data.funds, ...data.stocks].some(waitingForPrice)) ? 15_000 : false,
  })
  const data = dataQuery.data
  const all = data ? [...data.funds, ...data.stocks] : []
  const holdings = all.filter(isHeld)
  const closed = all.filter(row => !isHeld(row))
  const estimated = holdings.some(row => row.estimated)
  const missing = holdings.filter(row => row.mayMissShares)
  const latestPriceDate = holdings.map(row => row.priceDate ?? '').sort().at(-1) || null
  return <main className={styles.page}>
    <PageHeader title="投资" description={`${holdings.length} 个持仓 · ${isOwner ? '支付宝基金按账单自动生成，' : ''}净值和收盘价自动更新`} action={<div className={styles.actions}>
      <MonthInput {...monthInput} />{isOwner && <Button secondary onClick={() => setAdd(true)}>新增持仓</Button>}
    </div>} />
    {data && <FundNotes funds={data.fundInTransit} />}
    <ReadState query={dataQuery}>{data && (all.length === 0
      ? <Card title="暂无持仓">{isOwner && <><p className={styles.note}>导入支付宝账单后，基金持仓会自动生成。其他基金和股票请先在「账户」建立投资账户，再新增持仓。</p>
        <Link href="/accounts">管理投资账户</Link></>}
      </Card> : <>
      <div className={styles.metrics}>
        <Metric label="持仓市值" kpi={data.marketValue} hint={`基金 ${wholeYuan(data.marketValue.fundCents)} · 股票 ${wholeYuan(data.marketValue.stockCents)}`} />
        <Metric label="本月收益" value={data.monthReturn.value} signed badge={<Pill tone="blue">{percent(data.monthReturn.rate, true)}</Pill>}
          hint={`基金 ${wholeYuan(data.monthReturn.fundCents, true)} · 股票 ${wholeYuan(data.monthReturn.stockCents, true)}`} />
        {data.totalReturn && <Metric label="累计收益" value={data.totalReturn.value} signed badge={<Pill tone="blue">{percent(data.totalReturn.rate, true)}</Pill>}
          hint={<>累计投入 {wholeYuan(data.totalReturn.investedCents)}
            {data.totalReturn.realized.cents !== 0 && <><br /><span className={styles.nowrap}>持有收益 {signedMoney(data.totalReturn.holding)}</span> · <span className={styles.nowrap}>已实现 {signedMoney(data.totalReturn.realized)}</span></>}</>} />}
        <Metric label="净值日期" value={data.priceDate ? formatDate(data.priceDate) : null} badge={<Pill>自动</Pill>} hint={`下次更新 · ${formatDate(data.nextUpdate)}`} />
      </div>
      {holdings.some(waitingForPrice) && <p className={styles.note} role="status">后台正在获取缺少的价格，页面会自动更新。</p>}
      <div className={styles.investGrid}>
        <Card title="资产配置">
          <StackedBar label="持仓配置" items={data.allocation.map(item => ({ name: item.name, value: item.cents, color: allocationColors[item.type] }))} />
          {data.allocation.map(item => <LineItem key={item.type} name={<><i className={styles.swatch} style={{ background: allocationColors[item.type] }} />{item.name}</>}
            value={<><Money value={item.cents} whole /> <small>{percent(item.share)}</small></>} />)}
          <p className={`${styles.note} ${styles.sectionGap}`}>权益类 {percent(data.equityShare)} · 债券基金 {percent(data.bondShare)}</p>
        </Card>
        <div className={styles.stack}>
          <HoldingTable title="基金" holdings={data.funds.filter(isHeld)} priceDate={latestPriceDate} value={data.marketValue.fundCents} select={setHolding} />
          {isOwner && (estimated || missing.length > 0) && <div className={styles.note}>
            {estimated && <p>标有「份额为估算」的基金按买入金额、费率和净值推算份额，点基金名称后用「更新份额」填入支付宝显示的份额即可更正。</p>}
            {missing.length > 0 && <p>{missing.map(item => `「${item.name}」`).join('')}可能还有账单之前买入的份额，现有账单无法确定数量，没有计入。</p>}
          </div>}
          <HoldingTable title="股票" holdings={data.stocks.filter(isHeld)} priceDate={latestPriceDate} value={data.marketValue.stockCents} select={setHolding} />
          {closed.length > 0 && <ClosedHoldings holdings={closed} select={setHolding} />}
        </div>
      </div>
    </>)}</ReadState>
    {add && <HoldingForm close={() => setAdd(false)} />}
    {holding && <HoldingDialog holding={all.find(row => row.id === holding.id) ?? holding} close={() => setHolding(undefined)} />}
  </main>
}

const isHeld = (holding: VisibleHolding) => holding.shares !== '0'
const signedMoney = ({ cents }: Amount) => cents === null ? '未知' : money(cents, 'CNY', true)

function Gain({ value, notice = true }: { value: Amount; notice?: boolean }) {
  if (value.cents !== null) return <Money value={value} signed notice={notice} />
  return <><span className={styles.muted}>未知</span>{notice && <AmountNotice values={[value]} />}</>
}

function MonthReturn({ holding: { monthReturn, monthReturnFrom, monthReturnWaiting } }: { holding: VisibleHolding }) {
  return <>{monthReturnWaiting ? <span className={styles.muted}>等待新价格</span> : <Money value={monthReturn} signed />}
    {monthReturnFrom && <small className={styles.detail}>{formatDate(monthReturnFrom)}起</small>}</>
}

function ClosedHoldings({ holdings, select }: { holdings: VisibleHolding[]; select: (item: VisibleHolding) => void }) {
  return <Card><details><summary>已清仓 · {holdings.length} 只</summary>
    {holdings.map(item => <LineItem key={item.id} name={<button className={styles.textButton} type="button" onClick={() => select(item)}>{item.name}</button>}
      detail={`${securityTypes[item.type]} · ${accountLabel({ name: item.accountName, person: item.accountPerson })}`} value={item.realizedReturn && <><small>已实现</small> <Gain value={item.realizedReturn} /></>} />)}
  </details></Card>
}

function HoldingTable({ title, holdings, priceDate, value, select }: { title: string; priceDate: string | null; holdings: VisibleHolding[]; value: number | null; select: (item: VisibleHolding) => void }) {
  const withReturns = holdings.some(item => item.holdingReturn)
  return <Card title={title} aside={<small>{holdings.length} 只 · {wholeYuan(value)}</small>}>
    {holdings.length ? <Table labels={['名称', '类型', '账户', '持有', '市值', ...withReturns ? ['持有收益'] : [], '本月收益']} className={styles.holdingTable}>
      {holdings.map(item => <tr key={item.id}>
        <td data-label="名称"><button className={styles.textButton} type="button" onClick={() => select(item)}>{item.name}</button> {item.type === 'stock' && <small className={styles.nowrap}>{item.code}</small>}
          {(item.priceIssue || !item.priceDate || priceDate && item.priceDate < priceDate) && <span className={styles.priceMark}>
            <Pill tone="orange">{item.priceIssue ? '价格异常' : item.priceDate ? '价格较旧' : '价格待补充'}</Pill>
          </span>}</td>
        <td data-label="类型"><Pill tone={item.type === 'stock' ? 'orange' : 'blue'}>{securityTypes[item.type]}</Pill></td>
        <td data-label="账户">{item.accountName}<PersonTag person={item.accountPerson} /></td><td data-label="持有"><span className={styles.shares}>{sharesLabel(item.shares)} {item.type === 'stock' ? '股' : '份'}</span>
          {item.estimated && <span className={styles.priceMark}><Pill>份额为估算</Pill></span>}</td>
        <td data-label="市值"><Money value={item.marketValue} /></td>
        {item.holdingReturn && <td data-label="持有收益" className={styles.gain}><Gain value={item.holdingReturn} notice={!item.marketValue.partial} />
          {item.holdingReturnRate != null && <small className={styles.detail}>{percent(item.holdingReturnRate, true)}</small>}
          {item.realizedReturn?.cents != null && item.realizedReturn.cents !== 0 && <small className={styles.detail}>另已实现 {signedMoney(item.realizedReturn)}</small>}</td>}
        <td data-label="本月收益" className={styles.gain}><MonthReturn holding={item} /></td>
      </tr>)}
    </Table> : <p className={styles.note}>暂无{title}持仓。</p>}
  </Card>
}

export function HoldingDialog({ holding, close }: { holding: VisibleHolding; close: () => void }) {
  const isOwner = useIsOwner()
  const [form, setForm] = useState<'shares' | 'trade'>()
  const [remove, setRemove] = useState<string>()
  const trades = useQuery({ queryKey: ['trades', holding.id], queryFn: () => api.trades(holding.id) })
  const before = trades.data?.find(row => row.type === 'opening' && row.automatic && row.shares !== '0')
  const { cost, holdingReturn, holdingReturnRate, realizedReturn } = holding
  return <Dialog title={holding.name} close={close} drawer>
    <p><span className={styles.shares}>{sharesLabel(holding.shares)} {holding.type === 'stock' ? '股' : '份'}</span> · 单价 {holding.price ?? '待补充'} ·
      {' '}<span className={styles.nowrap}>{holding.priceDate ? formatDate(holding.priceDate) : '日期待补充'}</span>
      {holding.priceIssue && <> · <span className={styles.nowrap}>{formatDate(holding.priceIssue.date)}</span> 基金币种无法确认，未更新价格</>}</p>
    {isOwner && holding.estimated && <p className={styles.note}>份额为估算。点「更新份额」填入支付宝显示的份额即可更正，不会计为收益或亏损。</p>}
    <div className={styles.holdingFigures}>
      {isHeld(holding) && <><LineItem name="市值" value={<Money value={holding.marketValue} />} />
        {cost && <LineItem name="持有成本" value={cost.cents === null ? <span className={styles.muted}>未知</span> : <Money value={cost} />} />}
        {holdingReturn && <LineItem name="持有收益" detail="市值减去持有成本" value={<><Gain value={holdingReturn} notice={false} />{holdingReturnRate != null && <small className={styles.detail}>{percent(holdingReturnRate, true)}</small>}</>} />}</>}
      {realizedReturn && (!isHeld(holding) || realizedReturn.cents !== 0) && <LineItem name="已实现" detail="来自卖出和现金分红" value={<Gain value={realizedReturn} notice={false} />} />}
      <LineItem name="本月收益" value={<MonthReturn holding={holding} />} />
    </div>
    {cost && before && <p className={styles.note}>账单之前的 {sharesLabel(before.shares)} 份没有买入记录，按{formatDate(before.date)}的市值计入成本。</p>}
    {isOwner && <><div className={styles.actions}><Button secondary onClick={() => setForm('shares')}>更新份额</Button>
      <Button onClick={() => setForm('trade')}>录入交易</Button></div>
    <p className={styles.note}>送股或拆股请通过「录入交易」登记，直接更新份额会让收益显示虚假亏损。</p></>}
    <div className={styles.sectionGap}><ReadState query={trades} title="交易记录" empty={trades.data?.length === 0 ? '暂无交易。' : undefined}>
      <Card title="交易记录">{trades.data?.filter(row => row.type !== 'opening' || row.shares !== '0').map(row => <LineItem key={row.id} name={tradeNames[row.type]}
        detail={`${row.date} · ${row.shares} 份 · 手续费 ${money(row.feeCents)}`} value={<><Money value={row.amountCents} />
          {isOwner && row.type !== 'opening' && !row.automatic && <Button secondary onClick={() => setRemove(row.id)}>删除</Button>}</>} />)}</Card>
    </ReadState></div>
    {form === 'shares' && <SharesForm holding={holding} close={() => setForm(undefined)} />}
    {form === 'trade' && <TradeForm holding={holding} close={() => setForm(undefined)} />}
    {remove && <Dialog title="删除这笔投资交易" close={() => setRemove(undefined)}>
      <SaveForm label="确认删除" done={() => setRemove(undefined)} save={() => api.deleteTrade(remove)} /></Dialog>}
  </Dialog>
}
