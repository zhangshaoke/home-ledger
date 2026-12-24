import { useQuery } from '@tanstack/react-query'
import type { TransactionHiding, TransactionView } from '@ledger/shared'
import { api } from './api'
import { money, ReadState } from './display'
import { Dialog, SaveForm } from './forms'
import { kindName } from './transaction-row'
import styles from './styles/ui.module.css'

export function HidingEffect({ effect: { along, merchant, others, automatic }, hidden }: { effect: TransactionHiding; hidden: boolean }) {
  return <>
    <p>{hidden ? '这笔流水会重新显示' : '这笔流水不再显示'}，余额和统计保持不变。</p>
    {along > 0 && <p>它的 {along} 笔退款或手续费会一起{hidden ? '显示' : '隐藏'}。</p>}
    {hidden && automatic && <label className={styles.check}><input type="checkbox" name="merchant" /> 不再自动隐藏「{merchant}」的新流水</label>}
    {!hidden && merchant && !automatic && <label className={styles.check}><input type="checkbox" name="merchant" />
      <span>以后同一商户也自动隐藏{others > 0 && `，「${merchant}」现有的另外 ${others} 笔也一起隐藏`}</span></label>}
  </>
}

/** Hides a visible row or shows a hidden one again. */
export function HideTransaction({ entry, hidden, close }: { entry: TransactionView; hidden: boolean; close: () => void }) {
  // Read once for each opening. Afterwards the question has changed.
  const effect = useQuery({ queryKey: ['hiding', entry.id], queryFn: () => api.hiding(entry.id), gcTime: 0, staleTime: 'static' })
  return <Dialog title={hidden ? '恢复显示' : '隐藏流水'} close={close}>
    <p><strong>{entry.effectiveAt.slice(0, 10)} · {entry.counterparty || entry.description || kindName(entry.kind)} · {money(entry.amountCents, entry.currency)}</strong></p>
    <ReadState query={effect}>{effect.data && <SaveForm label={hidden ? '恢复显示' : '确认隐藏'} done={close}
      save={form => api.hide(entry.id, { action: hidden ? 'show' : 'hide', merchant: form.has('merchant') })}>
      <HidingEffect effect={effect.data} hidden={hidden} />
    </SaveForm>}</ReadState>
  </Dialog>
}
