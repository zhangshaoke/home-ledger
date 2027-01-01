import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Advice, AdviceDistribution, AdviceFigure, AdvicePartKey, AdvicePoint } from '@ledger/shared'
import { api, message } from '../api'
import { StackedBar } from '../charts'
import { Button, Card, formatDate, PageHeader, Pill } from '../components'
import { LineItem } from '../dashboard'
import { Money, monthLabel, percent, ReadState, wholeYuan } from '../display'
import { Dialog } from '../forms'
import { Link } from '../router'
import styles from '../styles/ui.module.css'

const partColors: Record<AdvicePartKey, string> = {
  ready: 'var(--ink)', broker: 'var(--orange-4)', deposit: 'var(--muted)', money: 'var(--blue-4)', bond: 'var(--blue-2)', broad_index: 'var(--blue)', mixed: 'var(--orange-3)',
  qdii: 'var(--blue-3)', stock: 'var(--orange)', transit: 'var(--prior-month)', unfilled: 'var(--border)', debt: 'var(--orange-2)', loan: 'var(--orange-ink)',
}
const nothing = '目前没有需要特别调整的地方。'
const disclaimer = '仅供参考，不构成投资建议'

const figureText = ({ value, unit, text }: AdviceFigure) => text ?? (unit === 'cents' ? wholeYuan(value) : unit === 'rate' ? percent(value)
  : unit === 'months' ? value.toFixed(1) + ' 个月' : value + ' 项')

const useAdvice = () => useQuery({ queryKey: ['advice'], queryFn: api.advice })
function useAdviceChange<T>(change: (input: T) => Promise<Advice>) {
  const cache = useQueryClient()
  return useMutation({ mutationFn: change, onSuccess: advice => { cache.setQueryData(['advice'], advice) } })
}

function Point({ point }: { point: AdvicePoint }) {
  const dismiss = useAdviceChange(api.dismissAdvice)
  return <article className={styles.batch}>
    <div className={styles.batchHead}>
      <div className={styles.actions}><strong>{point.title}</strong>{point.source === 'ai' && <Pill tone="blue">AI 建议</Pill>}
        {point.priority === 'high' && <Pill tone="orange">优先</Pill>}</div>
      <button type="button" className={styles.textButton} aria-label={`不适合我：${point.title}`} disabled={dismiss.isPending}
        onClick={() => dismiss.mutate(point.ids)}><small>不适合我</small></button>
    </div>
    <p>{point.reason}</p>
    <p className={styles.muted}>下一步：{point.step}</p>
    <div className={styles.adviceFigures}>{point.figures.map(figure =>
      <span key={figure.label}><small>{figure.label}</small> <strong className={styles.nowrap}>{figureText(figure)}</strong></span>)}</div>
    {point.notes.map(note => <small key={note} className={styles.detail}>{note}</small>)}
    {point.links.length > 0 && <div className={styles.adviceFigures}>{point.links.map(link => <Link key={link.href} href={link.href}>{link.label}</Link>)}</div>}
    {dismiss.error && <p role="alert" className={styles.error}>{message(dismiss.error)}</p>}
  </article>
}

/** Points, or one line when nothing is worth saying. */
function Points({ data, limit }: { data: Advice; limit?: number }) {
  return <>
    {data.points.slice(0, limit).map(point => <Point key={point.ids.join()} point={point} />)}
    {!data.points.length && <p className={styles.note}>{data.months.length || !data.skipped.length ? nothing : '数据还不够，补充账单和余额后再看。'}</p>}
    <small className={styles.detail}>{disclaimer}</small>
  </>
}

export function AdviceCard() {
  const advice = useAdvice()
  const data = advice.data
  return <ReadState query={advice} title="可以优化的地方">{data && <div className={styles.sectionGap}><Card title="可以优化的地方"
    aside={<Link href="/advice">{data.points.length > 3 ? `全部 ${data.points.length} 条` : '资金分布'}</Link>}>
    <Points data={data} limit={3} />
  </Card></div>}</ReadState>
}

/** What would be sent now, exactly as it would be sent. */
function Consent({ request, close }: { request: string | null; close: () => void }) {
  const enable = useAdviceChange(async () => {
    const enabled = await api.enableAdvice(true)
    return enabled.ai.request ? api.analyzeAdvice() : enabled
  })
  const content = request && JSON.stringify(JSON.parse(JSON.parse(request).messages[1].content), null, 2)
  return <Dialog title="开启 AI 建议" close={close}>
    <p className={styles.muted}>数字由账本计算。DeepSeek 只收到下面的编号、固定说明、类型和比例，用来排序和写建议。金额、账户、银行、基金、商户、姓名和单笔日期不会发送。</p>
    {request ? <>
      <pre className={styles.sent}>{content}</pre>
      <details><summary>完整的请求内容</summary><pre className={styles.sent}>{request}</pre></details>
    </> : <p className={styles.note}>现在没有要发送的内容。</p>}
    <p className={styles.muted}>开启后，导入账单、填写余额或进入新的月份，并且结果有明显变化时，会自动发送同类内容，每天最多一次。</p>
    <div className={`${styles.actions} ${styles.actionRow}`}><Button disabled={enable.isPending} onClick={() => enable.mutate(undefined, { onSuccess: close })}>{enable.isPending ? '正在分析…' : '开启并分析'}</Button>
      <Button secondary disabled={enable.isPending} onClick={close}>取消</Button></div>
    {enable.error && <p role="alert" className={styles.error}>{message(enable.error)}</p>}
  </Dialog>
}

function AiControls({ ai }: { ai: Advice['ai'] }) {
  const [asking, setAsking] = useState(false)
  const analyze = useAdviceChange(api.analyzeAdvice)
  const disable = useAdviceChange(() => api.enableAdvice(false))
  const on = ai.state === 'on'
  const error = analyze.error ?? disable.error
  return <div className={styles.note}>
    <div className={styles.batchHead}>
      <label className={styles.check}><input type="checkbox" role="switch" checked={on} disabled={ai.state === 'no_key' || disable.isPending || analyze.isPending}
        onChange={() => on ? disable.mutate(undefined) : setAsking(true)} />AI 建议</label>
      {on && <Button secondary disabled={analyze.isPending} onClick={() => analyze.mutate(undefined)}>{analyze.isPending ? '正在分析…' : '重新分析'}</Button>}
    </div>
    <p role="status">{ai.state === 'no_key' ? <>现在显示账本自己算出的结果。<Link href="/settings/ai">设置 DeepSeek API key</Link> 后可以开启 AI 建议。</>
      : !on ? '现在显示账本自己算出的结果，没有发送任何内容。'
        : ai.failed ? ai.analyzedAt ? `这次分析没有成功，先显示 ${formatDate(ai.analyzedAt)} 的建议，稍后自动重试。` : '这次分析没有成功，先显示账本自己算出的结果，稍后自动重试。'
          : ai.analyzedAt ? `${formatDate(ai.analyzedAt)} 分析` : '现在显示账本自己算出的结果。'}</p>
    {error && <p role="alert" className={styles.error}>{message(error)}</p>}
    {asking && <Consent request={ai.request} close={() => setAsking(false)} />}
  </div>
}

const barItems = ({ parts }: AdviceDistribution) => parts.map(part => ({ name: part.name, value: part.cents, color: partColors[part.key] }))

function Distribution({ history }: { history: AdviceDistribution[] }) {
  const now = history[history.length - 1]
  if (!now?.parts.length) return <Card title="资金分布"><p className={styles.note}>还没有余额或持仓。<Link href="/accounts">去「账户」填写</Link></p></Card>
  const past = history.filter(item => item.parts.length)
  return <Card title="资金分布" aside={<Link href="/accounts">查看账户</Link>}>
    <StackedBar label="资金分布" items={barItems(now)} />
    {now.parts.map(part => <div key={part.key} className={styles.adviceRow}>
      <strong><i className={styles.swatch} style={{ background: partColors[part.key] }} />{part.name}</strong>
      <Money value={part.cents} whole /><small className={styles.nowrap}>{part.share == null ? '' : percent(part.share)}</small>
    </div>)}
    <LineItem name="净资产" value={<Money value={now.totalCents} whole />} />
    <small className={styles.detail}>比例按全部资产计算{now.parts.some(part => part.key === 'debt') && '，负债相当于资产的比例'}。</small>
    {past.length > 1 && <div className={styles.sectionGap}><small>近 {past.length} 个月</small>
      {past.map(item => <div key={item.month} className={styles.adviceHistory}>
        <small>{monthLabel(item.month)}</small><StackedBar label={monthLabel(item.month) + '资金分布'} items={barItems(item)} compact />
        <small className={styles.nowrap}>{wholeYuan(item.totalCents)}</small>
      </div>)}</div>}
  </Card>
}

export function AdvicePage() {
  const advice = useAdvice()
  const data = advice.data
  return <main className={styles.page}>
    <PageHeader title="可以优化的地方" description={data?.months.length ? `按${data.months.map(monthLabel).join('、')}的完整账单计算` : '资金分布和建议'}
      action={<Link href="/">返回总览</Link>} />
    <ReadState query={advice}>{data && <div className={styles.overviewGrid}>
      <div className={styles.stack}>
        <Card title="建议"><AiControls ai={data.ai} /><Points data={data} /></Card>
        {(data.skipped.length > 0 || data.gaps.length > 0) && <Card title="还缺的数据">
          {data.skipped.map(item => <LineItem key={item.title} name={item.title} detail={`无法判断：${item.reason}`} />)}
          {data.gaps.map(gap => <LineItem key={gap.text} name={<Link href={gap.href}>{gap.text}</Link>} />)}
        </Card>}
      </div>
      <div className={styles.stack}><Distribution history={data.distribution} /></div>
    </div>}</ReadState>
  </main>
}
