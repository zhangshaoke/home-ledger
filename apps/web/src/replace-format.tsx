import { useQuery } from '@tanstack/react-query'
import type { ImportBatch, Replacement } from '@ledger/shared'
import { api } from './api'
import { money, ReadState } from './display'
import { Dialog, SaveForm } from './forms'
import styles from './styles/ui.module.css'

export function ReplacementEffect({ effect: { kept, added, removed, hidden, once, onceHidden } }: { effect: Replacement }) {
  const lost = removed.some(row => row.lost.length)
  return <>
    {kept > 0 && <p>{kept} 笔两份都有，改用这份账单的写法。分类、备注、合并和隐藏都保留。</p>}
    {added > 0 && <p>{added} 笔只有这份账单有，会记入账本。</p>}
    {once.length > 0 && <>
      <p>下面 {once.length} 笔，你回答过「是另一笔」。{once.some(row => row.card) ? '这份账单印了卡号，能看出' : '从这份账单看，'}账本里其实把同一笔记了两次。改用后这个回答不再算数，每笔只记一次：</p>
      <ul>{once.map((row, i) => <li key={i}>{row.date} · {row.name || '未写名称'} · {money(row.cents, row.currency)}{row.card && ` · 尾号 ${row.card}`}{row.lost.length > 0 && <strong> · 会丢失：{row.lost.join('、')}</strong>}</li>)}</ul>
    </>}
    {onceHidden > 0 && <p>{once.length > 0 ? '另外有' : '有'} {onceHidden} 笔隐藏的流水，你也回答过「是另一笔」，其实也记了两次，改用后只记一次。</p>}
    {removed.length > 0 && <>
      <p>{removed.length} 笔这份账单没有，会从账本里去掉{lost && '，你写过的内容也会一起删掉'}：</p>
      <ul>{removed.map((row, i) => <li key={i}>{row.date} · {row.name || '未写名称'} · {money(row.cents, row.currency)}{row.lost.length > 0 && <strong> · 会丢失：{row.lost.join('、')}</strong>}</li>)}</ul>
    </>}
    {hidden > 0 && <p>另外有 {hidden} 笔隐藏的流水这份账单没有，也会去掉。</p>}
  </>
}

/** Books the days of a file from it, and no longer from another format of the same account. */
export function ReplaceFormat({ batch, hash, close }: { batch: ImportBatch; hash: string; close: () => void }) {
  // Read once for each opening. What is confirmed is what was shown.
  const effect = useQuery({ queryKey: ['replacement', batch.id, hash], queryFn: () => api.replacement(batch.id, hash), gcTime: 0, staleTime: 'static', retry: false })
  const { kept = 0, added = 0, removed = [], hidden = 0 } = effect.data ?? {}
  return <Dialog title="改用这份账单" close={close}>
    <p><strong>{batch.filename}</strong></p>
    <p className={styles.note}>这份账单完整记录的日子，改用它来记账，不再用另一种格式的账单。</p>
    <ReadState query={effect}>{effect.data && (kept + added + removed.length + hidden
      ? <SaveForm label="确认改用" done={close} save={() => api.replaceFormat(batch.id, hash, effect.data.plan)}><ReplacementEffect effect={effect.data} /></SaveForm>
      : <p>没有要换的。剩下的日子，这份账单可能不完整，继续用另一种格式的账单。</p>)}</ReadState>
  </Dialog>
}
