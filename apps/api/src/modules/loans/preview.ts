import type { LoanPreview } from '@ledger/shared'
import type { JournalLedger } from '../journal/figures'
import { monthEnd, monthOffset, monthRange, shanghaiToday } from '../metrics/ledger'

const bridgeNames = { timing: '跨期入账', unknown_account: '付款账户不明', by_hand: '手动账户的流水', not_yet: '还没到日子的转账', loan_repaid: '还本金', loan_start: '开始记房贷', loan_open: '贷款等账单', open: '未平' }

type Figure = { month: string | null; name: string; cents: number | null }

/** The figures that the pages show about the books as a whole, for today and for every month. */
async function figuresOf(ledger: JournalLedger, months: string[]): Promise<Figure[]> {
  const today = shanghaiToday()
  const figures: Figure[] = []
  const add = (month: string | null, name: string, cents: number | null) => figures.push({ month, name, cents })
  const worthOn = async (day: string) => (await ledger.netWorth(day)).total
  const since = async (day: string, until: string) => {
    if (ledger.loanStarts(day, until)) return null
    const [before, after] = [await worthOn(day), await worthOn(until)]
    return before.cents === null || after.cents === null ? null : after.cents - before.cents
  }
  const now = await ledger.netWorth(today)
  add(null, '净资产', now.total.cents)
  add(null, '资产', now.assets.cents)
  add(null, '负债', now.liabilities.cents)
  for (const { name, total } of await ledger.groups(today)) add(null, name, total.cents)
  for (const [person, name] of new Map(ledger.accounts.flatMap(account => account.person === undefined ? [] : [[account.personId as 1 | 2, account.person] as const]))) {
    add(null, `${name}的净资产`, (await ledger.netWorth(today, person)).total.cents)
  }
  add(null, '今年的净资产变化', await since(monthEnd(monthOffset(today.slice(0, 4) + '-01', -1)), today))
  for (const month of months) {
    const range = monthRange(month)
    const { total, liabilities } = await ledger.netWorth(range.to)
    add(month, '月末净资产', total.cents)
    add(month, '月末负债', liabilities.cents)
    add(month, '净资产变化', await since(monthEnd(monthOffset(month, -1)), range.to))
    const { income, expense, surplus } = ledger.totals(range)
    add(month, '收入', income.cents)
    add(month, '支出', expense.cents)
    add(month, '结余', surplus.cents)
    add(month, '其他调整', (await ledger.adjustments(range)).cents)
    add(month, '未记录账户往来', ledger.unrecorded(range).cents)
    for (const { key, value } of ledger.parts(range)) add(month, bridgeNames[key], value.cents)
  }
  return figures
}

/** What differs between two states of the books. Today first, then the latest month. */
export async function changesOf(before: JournalLedger, after: JournalLedger): Promise<LoanPreview['changes']> {
  const current = shanghaiToday().slice(0, 7)
  const months = [...new Set([...before.months(current), ...after.months(current)])].sort().reverse()
  const [old, now] = [await figuresOf(before, months), await figuresOf(after, months)]
  const key = ({ month, name }: Figure) => `${month ?? ''} ${name}`
  const [was, is] = [old, now].map(list => new Map(list.map(figure => [key(figure), figure])))
  // A line that is not there is zero on the page.
  const value = (figure: Figure | undefined) => figure ? figure.cents : 0
  const order = [null, ...months]
  return [...new Map([...now, ...old].map(figure => [key(figure), figure])).values()]
    .map(({ month, name }) => ({ month, name, before: value(was.get(key({ month, name, cents: 0 }))), after: value(is.get(key({ month, name, cents: 0 }))) }))
    .filter(change => change.before !== change.after).sort((a, b) => order.indexOf(a.month) - order.indexOf(b.month))
}
