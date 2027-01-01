import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ImportBatch } from '@ledger/shared'
import { useDailyImports, useImports, useIntake } from '../hooks'
import { Button, Card, formatDate, Input, PageHeader, PersonTag, Pill, Segmented } from '../components'
import { api, message } from '../api'
import { MailboxLine } from '../mailbox'
import { batchError, hasLockedPdf, passwordForm } from '../password'
import { ReplaceFormat } from '../replace-format'
import { Link } from '../router'
import { statementFiles } from '../statement-files'
import { Inbox } from './inbox'
import styles from '../styles/ui.module.css'

type ImportFilter = 'all' | 'waiting' | 'completed'
const batchStatus = { pending: '待重试', waiting_password: '等待解压密码', waiting_login: '等待确认是谁的', waiting_card: '等待确认是哪张卡', completed: '已完成', rejected: '已拒绝' }
const status = (batch: ImportBatch) => <Pill tone={batch.status === 'completed' ? 'blue' : batch.status === 'pending' ? 'neutral' : 'orange'}>{batchStatus[batch.status]}</Pill>
const lockedNote = '压缩包里有 PDF 需要单独的打开密码，请在该 PDF 的导入记录中填写。'

/** The mail of a card prints sums and no number of rows. */
const totalsNote = (note: string) => note.includes('disagree') ? '读到的明细和账单上的合计对不上，请核对笔数和金额。'
  : note.includes('unreadable') ? '有几笔明细读不出来，没有记，请核对。'
    : note.includes('summary-only') ? '这封邮件只有合计，没有明细，所以没有流水可记。'
      : '没有读到账单上的合计，少了几笔也看不出来，请核对笔数和金额。'

const isWaiting = ({ status }: ImportBatch) => status !== 'completed' && status !== 'rejected'

/** A mail comes every day, so all of them are one entry that opens. */
function DailyMails() {
  const { data } = useDailyImports()
  if (!data) return null
  const last = data.batches.find(batch => batch.day)?.day
  return <article className={styles.batch}>
    <div className={styles.batchHead}>
      <div><strong>{data.name}</strong><small className={styles.detail}>共 {data.total} 封{last && ` · 最近 ${last}`}</small></div>
      <Pill tone={data.failed ? 'orange' : 'blue'}>{data.failed ? `${data.failed} 封未导入` : '已完成'}</Pill>
    </div>
    <details><summary>{data.total > data.batches.length ? `最近 ${data.batches.length} 封` : '每封邮件'}</summary>
      {data.batches.map(batch => <div className={styles.coverage} key={batch.id}>
        <div className={styles.batchHead}><span>{batch.day ?? `${formatDate(batch.createdAt)} 收到`}</span>
          {batch.status === 'completed' ? <small>{batch.coverage.reduce((sum, item) => sum + item.parsed, 0)} 笔</small> : status(batch)}</div>
        {batch.error && <p className={styles.error}>{batchError(batch.error)}</p>}
      </div>)}
    </details>
  </article>
}

function ImportHistory({ batches, page, setPage, loading, error }: {
  batches: ImportBatch[]; page: number; setPage: (page: number) => void; loading: boolean; error: unknown
}) {
  const { upload, password } = useIntake()
  const [filter, setFilter] = useState<ImportFilter>('all')
  const [file, setFile] = useState<File>()
  const [passwordError, setPasswordError] = useState('')
  const [replacing, setReplacing] = useState<{ batch: ImportBatch; hash: string }>()
  const busy = upload.isPending || password.isPending
  const filtered = batches.filter(batch => filter === 'all' || (filter === 'waiting'
    ? isWaiting(batch) : batch.status === 'completed'))
  const dailies = useDailyImports().data
  const showDailies = page === 1 && Boolean(filter === 'waiting' ? dailies?.batches.some(isWaiting) : dailies?.total)
  return <main className={styles.page}>
    <PageHeader title="导入" description="上传微信、支付宝和银行的账单，或招行「每日信用管家」邮件。" />
    <MailboxLine />
    <div className={styles.importGrid}>
      <Card title="上传账单">
        <form className={styles.uploadForm} onSubmit={e => {
          e.preventDefault()
          if (file) upload.mutate(file, { onSuccess: () => setPage(1) })
        }}>
          <label>选择文件<Input type="file" accept=".csv,.xlsx,.xls,.zip,.eml,.pdf" onChange={e => setFile(e.target.files?.[0])} /></label>
          <p className={styles.note}>支持 CSV、XLSX、XLS、PDF、ZIP 和 EML，单个文件最多 8 MB。加密 ZIP 或设有打开密码的 PDF，上传后可填写密码。密码只用一次，不会保存。</p>
          <details><summary>支持哪些账单，怎么拿到</summary>
            <p className={styles.note}>＊ 还没用真账单核对过，导入后请看一下笔数和金额。<br />收到的 ZIP 不用解压，直接上传。微信和支付宝的解压密码在它们的消息里。菜单名称可能会变。</p>
            <ul className={styles.fileList}>{statementFiles.map(({ name, file, from, unconfirmed }) => <li key={name + file}><strong>{name}{unconfirmed && '＊'}</strong> {file}<small className={styles.detail}>{from}</small></li>)}</ul></details>
          <Button type="submit" disabled={!file || busy}>{upload.isPending ? '导入中…' : '开始导入'}</Button>
        </form>
        {upload.error && <p role="alert" className={styles.error}>{message(upload.error)}</p>}
        {upload.data && <p role="status" className={styles.muted}>{hasLockedPdf(upload.data) ? lockedNote : batchStatus[upload.data.status]}</p>}
        <AiStatus />
      </Card>
      <Card title="导入记录" aside={<Segmented<ImportFilter> items={[
        { value: 'all', label: '全部' }, { value: 'waiting', label: '待处理' }, { value: 'completed', label: '已完成' },
      ]} value={filter} change={setFilter} />}>
        {error ? <p role="alert" className={styles.error}>{message(error)}</p> : filtered.length === 0 && !showDailies && <p role={loading ? 'status' : undefined} className={styles.note}>{loading ? '正在加载…' : '暂无导入记录。'}</p>}
        {showDailies && <DailyMails />}
        {filtered.map(batch => <article className={styles.batch} key={batch.id}>
          <div className={styles.batchHead}>
            <div><strong>{batch.filename}</strong><small className={styles.detail}>{formatDate(batch.createdAt)}</small></div>
            {status(batch)}
          </div>
          {hasLockedPdf(batch) && <p className={styles.note}>{lockedNote}</p>}
          {batch.coverage.filter(item => item.source !== 'locked_pdf').map(item => <div className={styles.coverage} key={item.hash}>
            <small>{item.name ?? item.source}<PersonTag person={item.person} />{item.person === null && '（还不知道是谁的）'} · 解析 {item.parsed} · 跳过 {item.skipped} · 拒绝 {item.rejected}</small>
            {item.coverageNote && <p className={styles.error}>{item.headerTotal === null ? totalsNote(item.coverageNote) : `账单标注 ${item.headerTotal} 条，实际读取 ${item.parsed + item.skipped + item.rejected} 条。`}</p>}
            {item.unconfirmed && <p className={styles.note}>还没用真账单核对过。请看一下笔数和金额对不对。</p>}
            {item.unproven && <p className={styles.note}>这种账单不印余额和合计，少了几笔也看不出来。</p>}
            {item.overlap && item.overlap.rows > 0 && <p className={styles.note}>有 {item.overlap.rows} 笔所在的日子，另一种格式的账单已经记过，没有再记。</p>}
            {item.overlap && item.overlap.unmatched > 0 && <p className={styles.error}>其中 {item.overlap.unmatched} 笔在账本里找不到同样的，请核对。</p>}
            {item.overlap && item.overlap.unclear > 0 && <p className={styles.note}>有 {item.overlap.unclear} 笔可能和账本里的是同一笔，请在「待处理」中选择。</p>}
            {item.overlap && item.overlap.rows > 0 && batch.status === 'completed' && <Button secondary onClick={() => setReplacing({ batch, hash: item.hash })}>改用这份账单</Button>}
          </div>)}
          {batch.error && <p role="alert" className={styles.error}>{batchError(batch.error)}</p>}
          {batch.status === 'pending' && <small className={styles.muted}>重新上传同一个文件可继续处理。</small>}
          {batch.status === 'waiting_login' && <p className={styles.note}>还不能确定这份账单是谁的，请在下方「待处理」中选择。选择前这份账单不计入账本。</p>}
          {batch.status === 'waiting_card' && <p className={styles.note}>这份账单没有印卡号，请在下方「待处理」中说明是哪张卡。在这之前一笔都不计入账本。</p>}
          {batch.status === 'waiting_password' && <form className={styles.inlineForm} onSubmit={async e => {
            e.preventDefault()
            const form = e.currentTarget
            const value = String(new FormData(form).get('password') ?? '')
            form.reset()
            setPasswordError('')
            try {
              await password.mutateAsync({ id: batch.id, password: value })
            } catch (error) {
              setPasswordError(message(error))
            } finally {
              password.reset()
            }
          }}>
            <label>{passwordForm(batch.filename).label}<Input type="password" autoComplete="off" name="password" required maxLength={1024} /></label>
            <Button type="submit" secondary disabled={busy}>{passwordForm(batch.filename).submit}</Button>
          </form>}
        </article>)}
        {(batches.length === 100 || page > 1) && <div className={styles.pager}>
          <Button secondary disabled={page === 1 || loading} onClick={() => setPage(page - 1)}>上一页</Button>
          <span>第 {page} 页</span>
          <Button secondary disabled={batches.length < 100 || loading} onClick={() => setPage(page + 1)}>下一页</Button>
        </div>}
        {passwordError && <p role="alert" className={styles.error}>{passwordError}</p>}
      </Card>
    </div>
    <Inbox />
    {replacing && <ReplaceFormat {...replacing} close={() => setReplacing(undefined)} />}
  </main>
}

function AiStatus() {
  const { data } = useQuery({ queryKey: ['ai-progress'], queryFn: api.aiProgress, refetchInterval: 5000 })
  if (!data) return null
  return <p role="status" className={styles.note}>{data.state !== 'on'
    ? <> {data.state === 'no_key' ? '未设置 DeepSeek API key' : 'AI 分类已关闭'} · <Link href="/settings/ai">去设置</Link></>
    : data.waitingMerchants ? `AI 正在分类 ${data.waitingMerchants} 个商户`
      : <>已自动分类 {data.automaticRows} 笔{data.guessedRows > 0 && <>，其中 <Link href="/transactions?category=guessed">{data.guessedRows} 笔是猜的</Link></>}
        {data.reviewMerchants > 0 && `，${data.reviewMerchants} 个商户待你确认`}</>
  }</p>
}

export function ImportsPage() {
  const [page, setPage] = useState(1)
  const batches = useImports(page)
  return <ImportHistory batches={batches.data ?? []} page={page} setPage={setPage} loading={batches.isFetching} error={batches.error} />
}
