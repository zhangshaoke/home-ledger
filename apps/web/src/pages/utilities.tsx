import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PetrolPrice, Utilities, UtilityEstimate, UtilityReading, UtilityTariff } from '@ledger/shared'
import { api } from '../api'
import { MonthBars } from '../charts'
import { Button, Card, Input, PageHeader, Pill } from '../components'
import { LineItem } from '../dashboard'
import { Money, money, monthLabel, ReadState, today, wholeYuan } from '../display'
import { cents, Dialog, field, options, SaveForm, Select } from '../forms'
import { useIsOwner } from '../role'
import { Link } from '../router'
import styles from '../styles/ui.module.css'

const certainties = { good: '较有把握', fair: '大致', rough: '很粗略' }
const readingNames = { balance: '余额', meter: '读数', bill: '账单' }
const share = (value: number) => Math.round(value * 100) + '%'
const span = ({ lowCents, highCents }: { lowCents: number; highCents: number }) => `${wholeYuan(lowCents)} 至 ${wholeYuan(highCents)}`
const day = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`
const estimated = <Pill>推算</Pill>

/** Kinds with a price per unit. Only these take figures of the provider here. */
type Priced = UtilityEstimate & { kind: 'electricity' | 'gas' }

type DialogState = { type: 'bills' | 'reading' | 'entries' | 'tariff'; item: Priced; tariff?: UtilityTariff }

export function UtilitiesPage() {
  const isOwner = useIsOwner()
  const query = useQuery({ queryKey: ['utilities'], queryFn: api.utilities })
  const [dialog, setDialog] = useState<DialogState>()
  const data = query.data
  const close = () => setDialog(undefined)
  const of = (kind: UtilityEstimate['kind']) => data!.utilities.find(item => item.kind === kind)!
  const priced = (kind: Priced['kind']) => of(kind) as Priced
  const actions = (item: Priced) => isOwner && <div className={`${styles.actions} ${styles.sectionGap}`}>
    <Button secondary onClick={() => setDialog({ type: 'bills', item })}>录入账单</Button>
    <Button secondary onClick={() => setDialog({ type: 'reading', item })}>录入余额或读数</Button>
    {data!.readings.some(row => row.kind === item.kind) && <Button secondary onClick={() => setDialog({ type: 'entries', item })}>已录入</Button>}
  </div>
  return <main className={styles.page}>
    <PageHeader title="生活缴费" description="每月大概多少。推算不改变支出、分类和余额。" />
    <ReadState query={query}>{data && <div className={styles.stack}>
      <LineItem name="全部加起来每月" detail={data.total ? `推算在 ${span(data.total)} 之间` : `${data.missing.join('、')}还没有每月金额，所以没有合计。`}
        aside={data.total && estimated} value={data.total && `约 ${wholeYuan(data.total.cents)}`} />
      <div className={styles.utilityGrid}>
        <UtilityCard item={of('electricity')} hint={isOwner && of('electricity').last && !data.tariffs.some(row => row.kind === 'electricity') && <p className={`${styles.note} ${styles.sectionGap}`}>还没有电价，所以只推算金额。在页面底部「电费和燃气费的单价」里填好后，才能推算用电量。</p>} actions={actions(priced('electricity'))} />
        <UtilityCard item={of('fuel')} petrol={data.petrol} hint={isOwner && data.needsProvince && <p className={`${styles.note} ${styles.sectionGap}`}>还没有选省份，所以不显示油价。<Link href="/settings/province">在「设置」里选择</Link></p>} />
        <UtilityCard item={of('gas')} actions={actions(priced('gas'))} />
        <div className={styles.stack}><SmallCard item={of('water')} /><SmallCard item={of('phone')} /></div>
      </div>
      <details><summary>电费和燃气费的单价</summary><div className={`${styles.stack} ${styles.sectionGap}`}>{[priced('electricity'), priced('gas')].map(item =>
        <Prices key={item.kind} item={item} tariffs={data.tariffs.filter(row => row.kind === item.kind)}
          edit={isOwner ? tariff => setDialog({ type: 'tariff', item, tariff }) : undefined} />)}</div></details>
    </div>}</ReadState>
    {dialog?.type === 'bills' && <BillsForm item={dialog.item} readings={data!.readings} close={close} />}
    {dialog?.type === 'reading' && <ReadingForm item={dialog.item} close={close} />}
    {dialog?.type === 'entries' && <Entries item={dialog.item} data={data!} close={close} />}
    {dialog?.type === 'tariff' && <TariffForm item={dialog.item} tariff={dialog.tariff} close={close} />}
  </main>
}

const isExact = ({ monthly }: UtilityEstimate) => monthly !== null && monthly.bills > 0 && monthly.bills === monthly.months.length
const lastName = (item: UtilityEstimate) => item.kind === 'fuel' ? '上次加油' : item.prepaid ? '上次充值' : '上次缴费'

function UtilityCard({ item, petrol, hint, actions }: { item: UtilityEstimate; petrol?: PetrolPrice | null; hint?: ReactNode; actions?: ReactNode }) {
  const { monthly, tier, last, fills, unit } = item
  const exact = isExact(item)
  const months = item.months.slice(-12)
  const note = item.misfits.length > 0 ? '电价可能变了，请核对页面底部的单价。' : item.note
  return <Card title={item.name} aside={monthly && (exact ? <Pill tone="blue">账单</Pill> : <Pill>推算 · {certainties[monthly.certainty]}</Pill>)}>
    {monthly && <>
      <div className={styles.hero}>{!exact && '约 '}{wholeYuan(monthly.cents)}<small> / 月</small></div>
      <small>{exact ? `近 ${monthly.months.length} 个月账单的平均` : `推算在 ${span(monthly)} 之间${item.kind === 'fuel' ? ' · 每次加油算到下一次为止' : ''}`}</small>
    </>}
    {months.length > 0 && <MonthBars label={item.name + '每月金额'} points={months.map(month => ({ label: month.month, value: Math.round(month.cents / 100) * 100,
      note: [month.bill ? '账单' : month.open ? '推算，按整月估计' : '推算', month.units !== null && `${month.units} ${unit}`].filter(Boolean).join(' · ') }))} />}
    {note && <p className={styles.note}>{note}</p>}
    {tier && <>
      <LineItem name={`${tier.year} 年第 ${tier.number} 档`} detail={`今年已用约 ${tier.used} ${unit}`} value={tier.left === null ? '最高档' : `离第 ${tier.number + 1} 档还有约 ${tier.left} ${unit}`} />
      <LineItem name="现在的价格" detail={tier.number > 1 && `1月1日起回到第 1 档，约 ¥${tier.resetPrice}`} value={`每${unit}约 ¥${tier.price}`} />
    </>}
    {!tier && item.derivedPrice !== null && <LineItem name="现在的价格" detail="由账单金额推出，不是官方单价" value={`每${unit}约 ¥${item.derivedPrice}`} />}
    {petrol && <PetrolLine price={petrol} />}
    {hint}
    {last && <LineItem name={lastName(item)} detail={last.date} value={<Money value={last.cents} whole />} />}
    {fills && <LineItem name={`近 12 个月加油 ${fills.times} 次`} detail="每次一般" value={`约 ${wholeYuan(fills.usualCents)}`} />}
    {months.length > 0 && <details className={styles.sectionGap}><summary>每月明细</summary>{[...item.months].reverse().map(month =>
      <LineItem key={month.month} name={month.month} detail={month.units !== null && `${month.bill ? '' : '约 '}${month.units} ${unit}`} aside={month.bill ? <Pill tone="blue">账单</Pill> : estimated}
        value={month.bill ? money(month.cents) : `约 ${wholeYuan(month.cents)}`} />)}<Correction item={item} /></details>}
    {actions}
  </Card>
}

/** What the estimate said before the newest figure of the provider. */
function Correction({ item: { anchor, unit } }: { item: UtilityEstimate }) {
  return anchor && <LineItem name={`已按 ${anchor.date} 的${readingNames[anchor.type]}校正`} detail={anchor.estimated === null ? '之前没有可以比较的推算'
    : anchor.unit === 'cents' ? `校正前推算约 ${wholeYuan(anchor.estimated)}，差 ${wholeYuan(Math.abs(anchor.actual - anchor.estimated))}` : `校正前推算约 ${anchor.estimated} ${unit}，差 ${Math.abs(Math.round(anchor.actual - anchor.estimated))} ${unit}`}
    value={anchor.unit === 'cents' ? money(anchor.actual) : `${anchor.actual} ${unit}`} />
}

const changed = (value: number | null) => value === null ? '' : value === 0 ? '和上次一样' : `比上次${value < 0 ? '降' : '涨'} ${Math.abs(value).toFixed(2)}`

function PetrolLine({ price }: { price: PetrolPrice }) {
  return <LineItem name={`${price.stale ? '' : '今日'}油价（${price.province}）`}
    detail={`${day(price.validFrom)}起 · 来源：${price.source}${price.stale ? ` · ${day(price.fetchedOn)}查到的价格，之后没有更新` : ''}`}
    value={<div className={styles.petrolPrices}>{([['92 号', price.price92, price.change92], ['95 号', price.price95, price.change95]] as const).map(([name, yuan, change]) =>
      <span key={name}>{name} ¥{yuan.toFixed(2)}<small> {changed(change)}</small></span>)}</div>} />
}

function SmallCard({ item }: { item: UtilityEstimate }) {
  const { monthly, last } = item
  return <Card title={item.name} aside={monthly && `${isExact(item) ? '' : '推算约 '}${wholeYuan(monthly.cents)} / 月`}>
    {!monthly && item.note && <p className={styles.note}>{item.note}</p>}
    {last && <LineItem name={lastName(item)} detail={last.date} value={<Money value={last.cents} whole />} />}
  </Card>
}

function Prices({ item, tariffs, edit }: { item: UtilityEstimate; tariffs: UtilityTariff[]; edit?: (tariff?: UtilityTariff) => void }) {
  const link = (source: string) => source.match(/https:\/\/\S+$/)?.[0]
  return <Card title={item.name + '单价'} aside={edit && <Button secondary onClick={() => edit()}>新增单价</Button>}>
    {item.misfits.length > 0 && <p role="status" className={styles.note}><strong>电价可能变了。</strong>{item.misfits.join('、')} 的账单和这份单价相差 3% 以上，请核对单价。账单金额保持不变。</p>}
    {!tariffs.length && item.kind === 'electricity' && <p className={styles.note}>请照电费账单或当地供电公司公布的电价填写：每度多少元。按用量分档的填各档的年用电上限和单价，按峰谷计价的填峰价和谷价。</p>}
    {!tariffs.length && item.kind !== 'electricity' && <p className={styles.note}>没有找到可靠的官方单价，所以没有预填。{item.derivedPrice !== null ? '现在用账单推出的单价。' : '现在只推算金额。'}</p>}
    {tariffs.map(tariff => <LineItem key={tariff.id} name={`${tariff.validFrom} 起`} detail={<>
      {tariff.tiers.map((tier, i) => <span key={i} className={styles.detail}>{tariff.tiers.length > 1 && `第 ${i + 1} 档 · `}{tier.upTo === null ? tariff.tiers.length > 1 ? '以上' : '全部' : `每年 ${tier.upTo} ${item.unit}以内`} · {
        tariff.timeOfUse ? `峰 ¥${tier.peak} · 谷 ¥${tier.valley}` : `¥${tier.price}`}</span>)}
      {tariff.timeOfUse && item.valley && <span className={styles.detail}>按峰谷计价 · 谷电占 {share(item.valley.share)}（{{ entered: '自己定的', bills: '由账单推出', guess: '只是猜测' }[item.valley.source]}）</span>}
      <span className={styles.detail}>来源：{tariff.source ? link(tariff.source) ? <a href={link(tariff.source)} target="_blank" rel="noreferrer">{tariff.source.replace(/\s*https:\S+$/, '')}</a> : tariff.source : '未注明'}{tariff.sourceDate && ` · ${tariff.sourceDate}`}</span>
    </>} value={edit && <Button secondary onClick={() => edit(tariff)}>编辑</Button>} />)}
  </Card>
}

const numeric = (text: string, name: string) => {
  if (!/^\d+(\.\d{1,4})?$/.test(text)) throw new Error(`请输入有效的${name}。`)
  return Number(text)
}

function BillsForm({ item, readings, close }: { item: Priced; readings: UtilityReading[]; close: () => void }) {
  const current = today().slice(0, 7)
  const thisYear = Number(current.slice(0, 4))
  const [year, setYear] = useState(current.endsWith('-01') ? thisYear - 1 : thisYear)
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter(month => month < current)
  const known = (month: string) => readings.find(row => row.kind === item.kind && row.type === 'bill' && row.fromDate === month + '-01' && row.date.startsWith(month))
  return <Dialog title={`录入${item.name}账单`} close={close}>
    <p className={styles.note}>照着供应商应用里每个月的账单填，不用全部填。账单只用来推算，不会成为流水，也不计入支出。</p>
    <label className={styles.sectionGap}>年份<select className={styles.input} value={year} onChange={event => setYear(Number(event.target.value))}>
      {[thisYear, thisYear - 1, thisYear - 2].map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
    {!months.length ? <p className={`${styles.note} ${styles.sectionGap}`}>今年还没有结束的月份。</p> : <SaveForm key={year} done={close} save={form => {
      const bills = months.flatMap(month => {
        const [units, amount] = [field(form, 'units-' + month), field(form, 'amount-' + month)]
        if (!units && !amount) return []
        if (!units || !amount) throw new Error(`${month} 要同时填用量和金额。`)
        return [{ month, units: numeric(units, '用量'), cents: cents(amount) }]
      })
      if (!bills.length) throw new Error('请至少填一个月的账单。')
      return api.saveBills({ kind: item.kind, bills })
    }}>
      <div className={styles.billRow} aria-hidden="true"><small>月份</small><small>用量（{item.unit}）</small><small>金额（元）</small></div>
      {months.map(month => <div key={month} className={styles.billRow}><span>{monthLabel(month)}</span>
        <Input name={'units-' + month} aria-label={`${month} 用量`} inputMode="decimal" defaultValue={known(month)?.units ?? ''} />
        <Input name={'amount-' + month} aria-label={`${month} 金额`} inputMode="decimal" defaultValue={known(month) ? (known(month)!.cents! / 100).toFixed(2) : ''} /></div>)}
    </SaveForm>}
  </Dialog>
}

function ReadingForm({ item, close }: { item: Priced; close: () => void }) {
  const types = { ...(item.prepaid && { balance: '余额' }), meter: '表上的读数', ...(item.kind === 'gas' && { bill: '跨月的账单' }) }
  const [type, setType] = useState(Object.keys(types)[0] as UtilityReading['type'])
  return <Dialog title={`录入${item.name}数字`} close={close}><SaveForm done={close} save={form => api.addReading({
    kind: item.kind, type, date: field(form, 'date'), fromDate: type === 'bill' ? field(form, 'from') : null,
    cents: type === 'meter' ? null : cents(field(form, 'amount')), units: type === 'balance' ? null : numeric(field(form, 'units'), '数字'),
  })}>
    <p className={styles.note}>填供应商应用里现在显示的数字，推算会经过这一点。读数要有两次才能算出用量。</p>
    <Select label="填什么" name="type" options={options(types)} value={type} onChange={value => setType(value as UtilityReading['type'])} />
    {type === 'bill' && <label>账单开始日期<Input name="from" type="date" max={today()} required /></label>}
    <label>{type === 'bill' ? '账单结束日期' : '日期'}<Input name="date" type="date" max={today()} required defaultValue={today()} /></label>
    {type !== 'balance' && <label>{type === 'meter' ? '读数' : '用量'}（{item.unit}）<Input name="units" inputMode="decimal" required /></label>}
    {type !== 'meter' && <label>{type === 'balance' ? '余额' : '金额'}（元）<Input name="amount" inputMode="decimal" required /></label>}
  </SaveForm></Dialog>
}

function Entries({ item, data, close }: { item: UtilityEstimate; data: Utilities; close: () => void }) {
  const rows = data.readings.filter(row => row.kind === item.kind)
  return <Dialog title={`${item.name} · 已录入`} close={close}>
    {!rows.length && <p className={styles.note}>没有录入的数字。</p>}
    {rows.map(row => <LineItem key={row.id} name={`${readingNames[row.type]} · ${row.fromDate ? `${row.fromDate} 至 ` : ''}${row.date}`}
      detail={[row.cents !== null && money(row.cents), row.units !== null && `${row.units} ${item.unit}`].filter(Boolean).join(' · ')}
      value={<SaveForm label="删除" secondary save={() => api.deleteReading(row.id)} />} />)}
  </Dialog>
}

function TariffForm({ item, tariff, close }: { item: Priced; tariff?: UtilityTariff; close: () => void }) {
  const [count, setCount] = useState(tariff?.tiers.length ?? 1)
  const [timeOfUse, setTimeOfUse] = useState(tariff?.timeOfUse ?? false)
  const tiers = Array.from({ length: count }, (_, i) => i)
  const price = (form: FormData, name: string) => numeric(field(form, name), '单价')
  return <Dialog title={`${tariff ? '编辑' : '新增'}${item.name}单价`} close={close}><SaveForm done={close} save={form => {
    const night = field(form, 'share')
    return api.saveTariff({
      kind: item.kind, validFrom: field(form, 'from'), timeOfUse, valleyShare: !timeOfUse ? tariff?.valleyShare ?? null : night ? numeric(night, '谷电比例') / 100 : null,
      source: field(form, 'source') || null, sourceDate: field(form, 'sourceDate') || null,
      tiers: tiers.map(i => ({ upTo: i === count - 1 ? null : numeric(field(form, 'upTo' + i), '上限'),
        // The other kind of price stays in the table, so that the choice can be taken back.
        price: timeOfUse ? tariff?.tiers[i]?.price ?? price(form, 'peak' + i) : price(form, 'price' + i),
        peak: timeOfUse ? price(form, 'peak' + i) : tariff?.tiers[i]?.peak ?? null, valley: timeOfUse ? price(form, 'valley' + i) : tariff?.tiers[i]?.valley ?? null })),
    }, tariff?.id)
  }}>
    <label>从哪天起<Input name="from" type="date" required defaultValue={tariff?.validFrom ?? today()} /></label>
    {item.kind === 'electricity' && <label className={styles.check}><input type="checkbox" checked={timeOfUse} onChange={event => setTimeOfUse(event.target.checked)} />按峰谷计价</label>}
    {timeOfUse && <label>谷电占比（%，留空就由账单推出）<Input name="share" inputMode="decimal" defaultValue={tariff?.valleyShare == null ? '' : tariff.valleyShare * 100} /></label>}
    <label>档数<select className={styles.input} value={count} onChange={event => setCount(Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    {tiers.map(i => <fieldset key={i} className={styles.tierFields}><legend>{count > 1 ? `第 ${i + 1} 档` : '单价'}</legend>
      {i < count - 1 && <label>每年用到（{item.unit}）<Input name={'upTo' + i} inputMode="decimal" required defaultValue={tariff?.tiers[i]?.upTo ?? ''} /></label>}
      {timeOfUse ? <><label>峰（元）<Input name={'peak' + i} inputMode="decimal" required defaultValue={tariff?.tiers[i]?.peak ?? ''} /></label>
        <label>谷（元）<Input name={'valley' + i} inputMode="decimal" required defaultValue={tariff?.tiers[i]?.valley ?? ''} /></label></>
        : <label>每{item.unit}（元）<Input name={'price' + i} inputMode="decimal" required defaultValue={tariff?.tiers[i]?.price ?? ''} /></label>}
    </fieldset>)}
    <label>来源<Input name="source" maxLength={300} defaultValue={tariff?.source ?? ''} /></label>
    <label>来源日期<Input name="sourceDate" type="date" defaultValue={tariff?.sourceDate ?? ''} /></label>
  </SaveForm>
  {tariff && <SaveForm label="删除这份单价" secondary done={close} save={() => api.deleteTariff(tariff.id)} />}</Dialog>
}
