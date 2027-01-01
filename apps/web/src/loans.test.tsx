import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AccountSummary, AccountsOverview, LoanNote, LoanPreview, LoanProposal, LoanView, Overview } from '@ledger/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountOverview, accounts, overview } from '../dev/fixtures'
import { BalanceDialog, balanceInput } from './balance'
import { AccountForm } from './forms'
import { Change, Changes, LoanForm, loanInput, LoanNotice, LoanStats, PrincipalDialog } from './loans'
import { AccountsPage } from './pages/accounts'
import { OverviewPage, repaidText } from './pages/overview'
import { RoleContext } from './role'

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-22T07:04:30Z') }) })
afterEach(() => { vi.useRealTimers() })

function render(page: ReactNode, data: [unknown[], unknown][] = []) {
  const client = new QueryClient()
  for (const [key, value] of data) client.setQueryData(key, value)
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>{page}</QueryClientProvider>)
  return { html, text: html.replace(/<[^>]*>/g, '') }
}
const note: LoanNote = { cents: 79_740_000, date: '2026-10-31', estimated: true, waiting: false, home: false }
const whole = (cents: number) => ({ cents, partial: false, reasons: [] })
const account: AccountSummary = { ...accounts.find(({ id }) => id === 'card')!, id: 'loan', name: '合成房贷', last4: null, repaymentDay: null, group: 'loan', mode: 'manual', balance: whole(-79_740_000), balanceSince: '2026-10-31', loan: note }
const page: AccountsOverview = { ...accountOverview, loan: note, groups: [...accountOverview.groups, { group: 'loan', name: '贷款', total: account.balance, accounts: [account] }] }
const view: LoanView = { ...note, id: 'loan', name: '合成房贷', converted: false, rate: 3.6, payees: [{ payee: '合成银行贷款还款', cents: 500_000, falling: false }], repaidCents: 260_000, interestCents: 240_000, openCents: 0,
  principals: [{ id: 'a', date: '2026-10-31', cents: 80_000_000, interestCents: null, correctionCents: 0, state: 'first' }],
  payments: [{ id: 'p', date: '2026-11-20', name: '合成银行贷款还款', cents: 500_000, repaidCents: 260_000, interestCents: 240_000, kind: 'instalment' }, { id: 'o', date: '2026-11-18', name: '账本以外的还款', cents: 10_000, repaidCents: null, interestCents: null, kind: 'outside' }] }
const detail = { account, month: '2026-12', inflow: whole(0), outflow: whole(0), change: whole(0), series: [{ month: '2026-12', value: account.balance }], entries: [], entryCount: 0 }
const shown = (owner: boolean, more: Partial<LoanView> = {}) => render(<RoleContext.Provider value={owner ? 'owner' : 'family'}><AccountsPage selection="loan" /></RoleContext.Provider>,
  [[['accounts', '2026-12'], page], [['account', 'loan', '2026-12'], detail], ...owner ? [[['loan', 'loan'], { ...view, ...more }] as [unknown[], unknown]] : []])
/** Words of bookkeeping that nobody has to know. */
const jargon = /借方|贷方|分录|权益|摊销|冲销|桥接|科目/

describe('a loan on the pages', () => {
  it('stands under the debts with its date, the word 估算 and the home that is not counted', () => {
    const { text, html } = shown(true)
    for (const words of ['含贷款 ¥797,400.00', '负债里有贷款 ¥797,400.00，从 2026年10月31日填的剩余本金估算。房子的价值没有算进净资产。', '剩余本金', '更新剩余本金', '估算', '已还本金¥2,600.00', '利息¥2,400.00', '年利率3.6%',
      '本金 ¥2,600.00 · 利息 ¥2,400.00', '本金和利息等下次填剩余本金后才知道', '不再记这笔贷款', '记贷款']) expect(text).toContain(words)
    expect(text).not.toMatch(jargon)
    expect(text).not.toContain('本月流入')
    expect(html.match(/>删除</g)).toHaveLength(1)
  })

  it('shows the family the debt and no way to change it', () => {
    const { text } = shown(false)
    for (const words of ['合成房贷', '剩余本金', '¥797,400.00', '估算']) expect(text).toContain(words)
    for (const words of ['更新剩余本金', '记贷款', '不再记', '补记', '利率', '编辑账户']) expect(text).not.toContain(words)
  })

  it('says 等账单 while a payment is missing, and never a figure for what is not known', () => {
    const { text } = render(<LoanStats view={{ ...view, repaidCents: null, interestCents: null, openCents: 260_000 }} />)
    expect(text).toContain('已还本金等账单')
    expect(text).toContain('利息等账单')
    expect(text).toContain('剩余本金和已导入的还款差 ¥2,600.00')
    expect(render(<LoanNotice loan={{ ...note, waiting: true, home: true }} />).text).toBe('负债里有贷款 ¥797,400.00，从 2026年10月31日填的剩余本金估算。它和已导入的还款还对不上，等账单。')
    expect(render(<LoanNotice loan={null} />).text).toBe('')
  })

  it('shows on the overview how much of the spending was principal, and no change across the start', () => {
    const data: Overview = { ...overview, expense: { ...overview.expense, repaid: { cents: 260_000, estimated: true } }, netWorth: { ...overview.netWorth, loan: note,
      yearChange: { cents: null, partial: true, reasons: ['loan_not_counted'] }, bridge: { ...overview.netWorth.bridge, named: [{ key: 'loan_repaid', value: whole(260_000) }, { key: 'loan_start', value: whole(-80_000_000) }, { key: 'loan_open', value: whole(1) }] } } }
    const { text } = render(<OverviewPage />, [[['overview', 'month', '2026-12'], data]])
    for (const words of ['其中还本金约 ¥2,600', '年初至今不比较，中间开始记房贷', '房子的价值没有算进净资产', '还本金', '开始记房贷', '贷款等账单', '未计房贷']) expect(text).toContain(words)
    expect([null, { cents: null, estimated: false }, { cents: 260_000, estimated: false }].map(repaidText)).toEqual(['', ' · 其中还本金还不知道', ' · 其中还本金 ¥2,600'])
    expect(render(<Change value={whole(500)} />).text).toBe('+¥5')
  })

  it('takes the remaining principal as a positive number for a whole day', () => {
    expect(balanceInput(account, '797,400')).toEqual({ date: '2026-12-22', balanceCents: -79_740_000 })
    const { text, html } = render(<BalanceDialog account={account} close={() => {}} />)
    expect(text).toContain('它表示当天结束时的数字')
    expect(html).toContain('max="2026-12-22"')
  })

  it('offers nothing in the form of the account that a loan rests on', () => {
    const settings: [unknown[], unknown][] = [[['settings'], { people: [] }]]
    const { text } = render(<AccountForm account={account} close={() => {}} />, settings)
    for (const words of ['账户分组', '更新方式', '币种', '每月还款日']) expect(text).not.toContain(words)
    expect(render(<AccountForm close={() => {}} />, settings).html).not.toContain('<option value="loan"')
  })
})

describe('a typed principal', () => {
  const [first] = view.principals
  const two: LoanView = { ...view, principals: [{ ...first, id: 'b', date: '2026-11-30', cents: 79_740_000, state: 'clear' }, first] }
  const dialog = (own: LoanView, start?: Parameters<typeof PrincipalDialog>[0]['start']) => render(<PrincipalDialog view={own} principal={own.principals[0]} close={() => {}} start={start} />)

  it('can be changed on its own line, and deleted only when there is another one', () => {
    expect(shown(true, two).html).toContain('aria-label="修改 2026年11月30日的剩余本金"')
    expect(shown(false).html).not.toContain('修改')
    const { html, text } = dialog(two)
    expect(html).toContain('value="797400.00"')
    expect(html).toContain('value="2026-11-30"')
    for (const words of ['看看哪些数字会变', '删除这个数字']) expect(text).toContain(words)
    // It must not send the form, which would ask for a correction instead.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>删除这个数字/)
    expect(dialog(view).text).not.toContain('删除这个数字')
    expect(dialog(view).text).toContain('只填过这一个，所以不能删除')
  })

  it('shows before and after, and says what is done', () => {
    const preview: LoanPreview = { start: '2026-10-31', changes: [{ month: null, name: '贷款', before: -79_740_000, after: -79_000_000 }] }
    const changed = dialog(two, { input: { date: '2026-11-29', cents: 79_000_000 }, preview }).text
    for (const words of ['2026年11月30日的 ¥797,400.00 改成 2026年11月29日的 ¥790,000.00。', '今天 · 1 个数字', '现在', '以后', '保存', '返回修改']) expect(changed).toContain(words)
    const gone = dialog(two, { input: null, preview }).text
    expect(gone).toContain('删除 2026年11月30日的 ¥797,400.00。就像没有填过它一样。')
    expect(gone).not.toMatch(jargon)
  })
})

describe('setting up a loan', () => {
  const proposal: LoanProposal = { available: true, accounts: [{ id: 'old', name: '手记的房贷', cents: -80_000_000, date: '2026-10-31' }], payments: [
    { payee: '合成银行贷款还款', name: '合成银行贷款还款', cents: 500_000, count: 11, last: '2026-11-20', day: 20, fallCents: null }, { payee: '合成房东', name: '合成房东', cents: 300_000, count: 2, last: '2026-11-21', day: 21, fallCents: null }] }
  const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.set(name, value); return data }
  const typed = { name: '房贷', account: '', principal: '800,000.00', date: '2026-10-31', rate: '3.6', 'payment-0': 'on' }

  it('asks only for what is needed and chooses what says that it repays a loan', () => {
    const { text, html } = render(<LoanForm close={() => {}} />, [[['loans', 'new'], proposal]])
    for (const words of ['剩余本金（元）', '年利率（%，不知道可以空着）', '哪些还款是还这笔贷款的', '11 笔 · 多在每月 20 日', '看看哪些数字会变', '已经有账户在记这笔贷款吗']) expect(text).toContain(words)
    expect(html).toMatch(/name="payment-0" checked=""/)
    expect(html).not.toMatch(/name="payment-1" checked=""/)
    expect(text).not.toMatch(jargon)
    expect(render(<LoanForm close={() => {}} />, [[['loans', 'new'], { available: false, accounts: [], payments: [] }]]).text).toContain('请先在「设置」的「记账核对」里换回新算法')
  })

  it('proposes in plain words whether the payment stays the same or falls', () => {
    const chosen = (fallCents: number | null) => {
      const { html, text } = render(<LoanForm close={() => {}} />, [[['loans', 'new'], { ...proposal, payments: [{ ...proposal.payments[0], fallCents }, proposal.payments[1]] }]])
      expect(text).toContain('每月一样每月递减')
      // Only the payment that is ticked asks for it.
      expect(html.match(/type="radio"/g)).toHaveLength(2)
      return [text, html.match(/value="(\w+)" checked=""/)?.[1] ?? html.match(/checked="" value="(\w+)"/)?.[1]]
    }
    expect(chosen(null)[1]).toBe('same')
    expect(chosen(null)[0]).not.toContain('每月约少')
    expect(chosen(900)).toEqual([expect.stringContaining('最近 2026年11月20日 · 每月约少 ¥9.00'), 'falling'])
    expect(shown(true, { payees: [{ payee: '合成银行', cents: 514_200, falling: true }] }).text).toContain('合成银行，每月递减，最近一笔 ¥5,142.00')
  })

  it('reads the form, and refuses what is no amount or rate', () => {
    expect(loanInput(form(typed), proposal)).toEqual({ name: '房贷', accountId: null, principalCents: 80_000_000, date: '2026-10-31', rate: 3.6, payments: [{ payee: '合成银行贷款还款', cents: 500_000, falling: false }] })
    expect(loanInput(form({ ...typed, 'way-合成银行贷款还款 500000': 'falling' }), proposal).payments).toEqual([{ payee: '合成银行贷款还款', cents: 500_000, falling: true }])
    expect(loanInput(form({ ...typed, account: 'old', principal: '', rate: '' }), proposal)).toMatchObject({ accountId: 'old', principalCents: null, date: null, rate: null })
    expect(loanInput(form({ ...typed, account: 'old', principal: '5' }), proposal)).toMatchObject({ accountId: 'old', principalCents: 500, date: '2026-10-31' })
    for (const change of [{ principal: '' }, { date: '' }, { principal: '80万' }, { principal: '-5' }, { rate: '三' }, { rate: '3.60001' }, { rate: '-1' }]) expect(() => loanInput(form({ ...typed, ...change }), proposal)).toThrow(/请/)
  })

  it('lists every changed figure, before and after', () => {
    const preview: LoanPreview = { start: '2026-10-31', changes: [{ month: null, name: '净资产', before: 100_000_000, after: 20_260_000 }, { month: '2026-10', name: '净资产变化', before: 5, after: null }, { month: '2026-10', name: '开始记房贷', before: 0, after: -80_000_000 }] }
    const { text } = render(<Changes preview={preview} />)
    expect(text).toContain('今天 · 1 个数字')
    expect(text).toContain('净资产¥1,000,000.00¥202,600.00')
    expect(text).toContain('2026年10月 · 2 个数字')
    expect(text).toContain('净资产变化¥0.05不比较')
    expect(render(<Changes preview={{ start: '', changes: [] }} />).text).toBe('没有数字会变。')
  })
})
