import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountLabel, isAdded, type TransactionView } from '@ledger/shared'
import { api, message } from '../api'
import { Button, Card, Input, PageHeader, Table } from '../components'
import { money, ReadState } from '../display'
import { Dialog, field, loanPrincipal, SaveForm, Select, transactionOption, useCategoryOptions } from '../forms'
import { HideTransaction } from '../hide-transaction'
import { useTransactions } from '../hooks'
import { useIsOwner } from '../role'
import { Link, useSearch } from '../router'
import { flowText, TransactionRow, transactionColumns } from '../transaction-row'
import styles from '../styles/ui.module.css'

export function TransactionsPage() {
  const isOwner = useIsOwner()
  const [edit, setEdit] = useState<TransactionView>()
  const [merge, setMerge] = useState<TransactionView>()
  const [hide, setHide] = useState<TransactionView>()
  // Only for this visit of the page, so neither the address nor the browser tells about hidden rows.
  const [hidden, setHidden] = useState(false)
  const { params, update } = useSearch()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const categories = useCategoryOptions()
  const filters = new URLSearchParams(params)
  filters.set('page', String(page))
  const result = useTransactions(filters, hidden)
  const data = result.data
  const filter = (name: string, value: string, replace = false) => update({ [name]: value, page: '', id: '' }, replace)
  return <main className={styles.page}>
    <PageHeader title="流水" description="查看交易和资金变动。" action={<div className={styles.actions}>
      <Link className={styles.secondaryButton} href="/transactions/categories">分类</Link>
      {isOwner && <Link className={styles.button} href="/import">导入账单</Link>}</div>} />
    <Card title="交易流水" aside={data && <small>{data.total} 笔</small>}>
      <div className={styles.filters}>
        <label>月份<Input type="month" value={params.get('month') ?? ''} onChange={e => filter('month', e.target.value)} /></label>
        <label>账户<select className={styles.input} value={params.get('account') ?? ''} onChange={e => filter('account', e.target.value)}>
          <option value="">全部账户</option>{data?.accounts.map(item => <option key={item.id} value={item.id}>{accountLabel(item)}</option>)}
        </select></label>
        <label>分类<select className={styles.input} value={params.get('category') ?? ''} onChange={e => filter('category', e.target.value)}>
          <option value="">全部分类</option><option value="none">待分类</option>{isOwner && <option value="guessed">猜的</option>}
          {categories.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>搜索交易<Input type="search" maxLength={128} placeholder="交易对方或说明" value={params.get('q') ?? ''}
          onChange={e => filter('q', e.target.value, true)} /></label>
        {data?.people && <label>谁的账户<select className={styles.input} value={params.get('person') ?? ''} onChange={e => filter('person', e.target.value)}>
          <option value="">全部</option>{data.people.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
        {isOwner && <label className={styles.check}><input type="checkbox" role="switch" checked={hidden}
          onChange={e => { setHidden(e.target.checked); update({ page: '' }, true) }} /> 显示已隐藏</label>}
      </div>
      {params.has('id') && <p className={styles.note}>只显示一笔流水。<Link href="/transactions">查看全部</Link></p>}
      {categories.error && <p role="alert" className={styles.error}>分类加载失败 · {message(categories.error)}</p>}
      <ReadState query={result} empty={data?.entries.length === 0 ? hidden ? '没有符合条件的已隐藏流水。' : '没有符合条件的流水。' : undefined}>
        {!!data?.entries.length && <Table labels={isOwner ? [...transactionColumns, '操作'] : transactionColumns} className={styles.transactionsTable}>
          {data.entries.map(entry => <TransactionRow key={entry.id} entry={entry} hidden={hidden} actions={isOwner && (hidden ? <Button secondary onClick={() => setHide(entry)}>恢复显示</Button> : <div className={styles.actions}>
            <Button secondary onClick={() => setEdit(entry)}>编辑</Button>
            <Button secondary onClick={() => setMerge(entry)}>{entry.mergedCopies?.length ? '合并记录' : '合并'}</Button>
            <Button secondary onClick={() => setHide(entry)}>隐藏</Button>
          </div>)} />)}
        </Table>}
        {data && (data.total > data.pageSize || page > 1) && <div className={styles.pager}>
          <Button secondary disabled={page <= 1 || result.isPlaceholderData} onClick={() => update({ page: String(page - 1) })}>上一页</Button>
          <span>第 {page} 页</span>
          <Button secondary disabled={page * data.pageSize >= data.total || result.isPlaceholderData} onClick={() => update({ page: String(page + 1) })}>下一页</Button>
        </div>}
      </ReadState>
    </Card>
    {edit && <Edit entry={edit} close={() => setEdit(undefined)} />}
    {hide && <HideTransaction entry={hide} hidden={hidden} close={() => setHide(undefined)} />}
    {merge && <Merge entry={data?.entries.find(row => row.id === merge.id) ?? merge} close={() => setMerge(undefined)} />}
  </main>
}

export function Edit({ entry, close }: { entry: TransactionView; close: () => void }) {
  const categories = useCategoryOptions()
  const [chosen, setChosen] = useState(entry.categoryId)
  const mayRepay = entry.kind === 'expense' || entry.categoryId === loanPrincipal
  return <Dialog title="编辑流水" close={close}><ReadState query={categories}>
    <SaveForm done={close} save={form => {
      const categoryId = field(form, 'category') || null
      return api.patchTransaction(entry.id, { categoryId, note: field(form, 'note') || null,
        ...(form.get('learn') && categoryId && categoryId !== loanPrincipal && entry.counterparty ? {
          saveAsRule: { field: 'counterparty', op: 'equals', value: entry.counterparty, categoryId },
        } : {}) })
    }}>
      <p>{entry.counterparty || entry.description}{entry.flow && <small className={styles.detail}>{flowText(entry)}</small>}</p>
      <Select label="分类" name="category" options={categories.data?.filter(item => mayRepay || item.id !== loanPrincipal) ?? []} value={entry.categoryId ?? ''} empty="待分类" onChange={setChosen} />
      {chosen === loanPrincipal && <p className={styles.note}>只对这一笔生效，不再计入支出。「账户」里记了这笔贷款的话，剩余本金会减去这一笔。</p>}
      <label>备注<textarea className={styles.input} name="note" defaultValue={entry.note ?? ''} rows={3} /></label>
      {entry.counterparty && chosen !== loanPrincipal && <label className={styles.check}><input type="checkbox" name="learn" /> 将选定分类保存为此商户的规则</label>}
    </SaveForm>
  </ReadState></Dialog>
}

function Merge({ entry, close }: { entry: TransactionView; close: () => void }) {
  const candidates = useQuery({ queryKey: ['merge-candidates', entry.id], queryFn: () => api.mergeCandidates(entry.id) })
  return <Dialog title="合并重复流水" close={close} drawer>
    <p>{entry.counterparty || entry.description} · {money(entry.amountCents, entry.currency)}</p>
    {entry.mergedCopies?.map(copy => <div className={styles.batch} key={copy.id}>
      <p>{copy.counterparty} · {copy.effectiveAt.slice(0, 10)} · {money(copy.amountCents, entry.currency)}{isAdded(copy.id) && ' · AI 补记'}</p>
      <SaveForm label="撤销合并" save={() => api.unmerge(entry.id, copy.id)} />
    </div>)}
    <ReadState query={candidates} empty={candidates.data?.length === 0 ? '暂无可合并的候选流水。' : undefined}>
      <SaveForm label="确认合并" done={close} save={form => api.merge(entry.id, field(form, 'other'))}>
        <Select label="重复流水" name="other" options={candidates.data?.map(transactionOption) ?? []} />
      </SaveForm>
    </ReadState>
  </Dialog>
}
