import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CategoryKind, CategorySummary, Rule } from '@ledger/shared'
import { api } from '../api'
import { MonthBars } from '../charts'
import { Button, Card, PageHeader, Pill, Segmented, Table } from '../components'
import { LineItem, Metric } from '../dashboard'
import { Money, money, MonthInput, percent, ReadState, useMonth, wholeYuan } from '../display'
import { Dialog, RuleForm, SaveForm } from '../forms'
import { useIsOwner } from '../role'
import { Link, useRoute, useSearch } from '../router'
import styles from '../styles/ui.module.css'

const kinds = [{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'transfer', label: '不计收支' }] as const
const base = '/transactions/categories'
const ruleFields = { counterparty: '交易对方', description: '交易说明', channel: '来源', currency: '币种' }
const ruleOps = { contains: '包含', equals: '等于', regex: '匹配' }

export function CategoriesPage({ selection }: { selection?: string }) {
  const isOwner = useIsOwner()
  const monthInput = useMonth()
  const { month } = monthInput
  const { params } = useSearch()
  const kind = kinds.find(item => item.value === params.get('kind')) ?? kinds[0]
  const [rule, setRule] = useState<Rule | 'new'>()
  const [remove, setRemove] = useState<Rule>()
  const summary = useQuery({ queryKey: ['category-summary', month, kind.value], queryFn: () => api.categorySummary(month, kind.value) })
  const data = summary.data
  const id = selection ?? data?.categories.find(category => category.cents !== 0)?.id
  const detail = useQuery({ queryKey: ['category', id, month], queryFn: () => api.category(id!, month), enabled: Boolean(id) })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules, enabled: isOwner && !id })
  const href = (id?: string) => `${base}${id ? '/' + encodeURIComponent(id) : ''}?month=${month}&kind=${kind.value}`
  const maxCategory = Math.max(0, ...data?.categories.map(row => row.cents) ?? [])
  const detailData = detail.data
  const ruleList = id ? detailData?.rules : rules.data
  const { navigate } = useRoute()
  return <main className={styles.page}>
    <PageHeader title="分类" description={`${month.slice(0, 4)}年${Number(month.slice(5))}月 · ${data?.categories.length ?? '…'} 个${kind.label}分类`} action={<div className={styles.actions}>
      <Link href={`/transactions?month=${month}`}>返回流水</Link><MonthInput {...monthInput} />
      <Segmented<CategoryKind> label="分类类型" items={[...kinds]} value={kind.value} change={value => navigate(`${base}?month=${month}&kind=${value}`)} />
    </div>} />
    <ReadState query={summary}>{data && <>
      {!data.count && <Card title="本月暂无分类流水">{isOwner && <><p className={styles.note}>导入账单后可查看各类收支，也可以先建立自动分类规则。</p><Link href="/import">导入账单</Link></>}</Card>}
      {!!data.count && <div className={styles.metrics}>
        <Metric label={`本月${kind.label}`} kpi={data.total} tone={kind.value === 'expense' ? 'orange' : undefined} hint={`${data.count} 笔 · 日均 ${wholeYuan(data.dailyAverageCents)}`} />
        <Metric label="最大分类" value={data.largest?.name ?? null} badge={<Pill>{percent(data.largest?.share ?? null)}</Pill>}
          hint={data.largest && `${wholeYuan(data.largest.cents)} ${data.largest.detail ?? ''}`} />
        <Metric label="涨幅最多" value={data.fastestGrowing?.name ?? null} badge={data.fastestGrowing?.changeRate != null && <Pill tone={percent(data.fastestGrowing.changeRate) === '0.0%' ? 'neutral' : 'orange'}>{percent(data.fastestGrowing.changeRate, true)}</Pill>}
          hint={data.fastestGrowing && `${wholeYuan(data.fastestGrowing.cents)} · 多了 ${wholeYuan(data.fastestGrowing.increaseCents)}`} />
        <Metric label="固定支出" value={kind.value === 'expense' ? data.fixed.cents : null} badge={<Pill>{percent(data.fixed.share)}</Pill>} hint={data.fixed.names.join(' · ')} />
      </div>}
      <div className={data.count || data.total.value.cents ? styles.masterGrid : styles.stack}>
        {!!(data.count || data.total.value.cents) && <Card title={kind.label + '分类'} aside={<small>较上月</small>}>
          {!data.categories.length && <p className={styles.note}>本月暂无此类流水。</p>}
          {data.categories.map(row => <CategoryLink key={row.id} row={row} maxCategory={maxCategory} selected={id === row.id} href={href(row.id)} />)}
          {!!(data.uncategorized.count || data.uncategorized.cents) && <Link href={`/transactions?month=${month}&category=none`} className={styles.itemLink}>
            待分类{data.uncategorized.count > 0 && ` ${data.uncategorized.count} 笔`} · {money(data.uncategorized.cents)}
          </Link>}
        </Card>}
        <div className={styles.stack}>
          {id && <ReadState query={detail}>{detailData && <Card title={detailData.name}
            aside={<div className={styles.actions}><Pill tone="orange">占比 {percent(detailData.share)}</Pill><Pill>{detailData.children.length} 个子类</Pill></div>}>
            <div className={styles.hero}><Money value={detailData.cents} hero /></div>
            <div className={styles.detailStats}>
              <div><small>较上月</small><strong><Money value={detailData.changeCents} signed whole /></strong></div>
              <div><small>近 6 个月均值</small><strong><Money value={detailData.sixMonthAverageCents} whole /></strong></div>
              <div><small>全年预计</small><strong><Money value={detailData.yearProjectionCents} whole /></strong></div>
            </div>
            <MonthBars points={detailData.months.map(point => ({ label: point.month, value: point.cents }))} />
            {/^(?:housing(?:-[4567])?|transport(?:-4)?)$/.test(detailData.id) && <Link href="/utilities">生活缴费：水、电、燃气、话费和加油费每月大概多少</Link>}
            {detailData.children.length ? <Table labels={['子类', '本月', '上月', '笔数']} className={styles.subcategoryTable}>
              {detailData.children.map(child => <tr key={child.id}>
                <td data-label="子类"><Link href={`/transactions?month=${month}&category=${encodeURIComponent(child.id)}`}>{child.name}</Link></td>
                <td data-label="本月"><Money value={child.cents} /></td><td data-label="上月"><Money value={child.previousCents} /></td>
                <td data-label="笔数">{child.count}</td></tr>)}
            </Table> : <p className={styles.note}>此分类暂无子类明细。</p>}
          </Card>}</ReadState>}
          {isOwner && <ReadState query={id ? detail : rules} title="自动分类规则"><Card title="自动分类规则" aside={<Button secondary onClick={() => setRule('new')}>新建规则</Button>}>
            {!ruleList?.length && <p className={styles.note}>暂无规则。</p>}
            {ruleList?.map(row => <LineItem key={row.id} name={`${ruleFields[row.field]}${ruleOps[row.op]} ${row.value}`}
              detail={<>归入 <Pill tone="orange">{row.categoryName}</Pill> · 本月 {row.monthHits} 笔</>}
              value={<div className={styles.actions}><Button secondary onClick={() => setRule(row)}>编辑</Button><Button secondary onClick={() => setRemove(row)}>删除</Button></div>} />)}
          </Card></ReadState>}
        </div>
      </div>
    </>}</ReadState>
    {rule && <RuleForm category={id} rule={rule === 'new' ? undefined : rule} close={() => setRule(undefined)} />}
    {remove && <Dialog title="删除自动分类规则" close={() => setRemove(undefined)}><p>{remove.value} → {remove.categoryName}</p>
      <SaveForm label="确认删除" done={() => setRemove(undefined)} save={() => api.deleteRule(remove.id)} /></Dialog>}
  </main>
}

function CategoryLink({ row, selected, href, maxCategory }: { maxCategory: number; row: CategorySummary['categories'][number]; selected: boolean; href: string }) {
  return <Link href={href} aria-current={selected ? 'true' : undefined} className={`${styles.itemLink} ${styles.categoryLink}`}>
    <strong>{row.name}</strong><span><Money value={row.cents} whole /> <small>{percent(row.changeRate, true)}</small></span>
    <div className={styles.progress} aria-label={`占最大分类 ${percent(maxCategory ? row.cents / maxCategory : 0)}`} role="img"><div style={{ width: Math.max(0, Math.min(100, (maxCategory ? row.cents / maxCategory : 0) * 100)) + '%' }} /></div>
  </Link>
}
