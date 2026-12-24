import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AccountDetail, AccountSummary, AccountsOverview, Overview } from '@ledger/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accountOverview, accounts, overview, overviewOf } from '../dev/fixtures'
import { BalanceCard, BalanceDialog, balanceInput, saveBalances } from './balance'
import { AccountsPage, NetWorthSum } from './pages/accounts'
import { EntryAmount } from './transaction-row'
import { Inbox } from './pages/inbox'
import { OverviewPage } from './pages/overview'
import { Router } from './router'

const now = new Date('2026-12-22T07:04:30Z')
beforeEach(() => { vi.useFakeTimers({ now }) })
afterEach(() => { vi.useRealTimers() })

const pick = (id: string, extra: Partial<AccountSummary> = {}): AccountSummary => ({ ...accounts.find(account => account.id === id)!, ...extra })
const none = { balanceSince: null, toVerify: true }
const partial = (cents: number) => ({ cents, partial: true, reasons: ['unverified_account' as const] })
const wallet = pick('alipay-balance', { ...none, balance: partial(-98765) })
const card = pick('card', none)
const bank = pick('citic')

function render(page: ReactNode, data: [unknown[], unknown][]) {
  const client = new QueryClient()
  for (const [key, value] of data) client.setQueryData(key, value)
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>{page}</QueryClientProvider>)
  return { html, text: html.replace(/<[^>]*>/g, '') }
}
const list = (...items: AccountSummary[]): AccountsOverview => ({ ...accountOverview,
  groups: accountOverview.groups.map(group => ({ ...group, accounts: items.filter(item => item.group === group.group) })) })
const detail = (account: AccountSummary): AccountDetail => ({ account, month: '2026-12', inflow: { cents: 100, partial: false, reasons: [] },
  outflow: { cents: 200, partial: false, reasons: [] }, change: { cents: -100, partial: false, reasons: [] }, series: [{ month: '2026-12', value: account.balance }], entries: [], entryCount: 0 })
const accountsPage = (account: AccountSummary, ...others: AccountSummary[]) => render(<AccountsPage selection={account.id} />,
  [[['accounts', '2026-12'], list(account, ...others)], [['account', account.id, '2026-12'], detail(account)]])

describe('entered balances', () => {
  it('stores card debt as a negative balance and uses the current minute only for wallets', () => {
    expect(balanceInput(card, '1,234.50')).toEqual({ date: '2026-12-22', balanceCents: -123450 })
    expect(Object.is(balanceInput(card, '0').balanceCents, 0)).toBe(true)
    expect(balanceInput(bank, '¥88')).toEqual({ date: '2026-12-22', balanceCents: 8800 })
    expect(balanceInput(wallet, '88.8')).toEqual({ date: '2026-12-22T15:04', balanceCents: 8880 })
    expect(balanceInput(wallet, '88.8', '2026-12-20')).toEqual({ date: '2026-12-20', balanceCents: 8880 })
  })

  it('skips empty lines and keeps saving after a failed one', async () => {
    const post = vi.fn(async (id: string) => {
      if (id === bank.id) throw new Error('网络中断')
      return { computedCents: null, differenceCents: null }
    })
    const values: Record<string, string> = { 'alipay-balance': 'abc', citic: '5', card: '100', ccb: '7' }
    const result = await saveBalances([wallet, bank, pick('wechat'), card, pick('ccb')], id => values[id] ?? '', post)
    expect(result).toEqual({ saved: 2, errors: { 'alipay-balance': '请输入有效金额，最多两位小数。', citic: '网络中断' } })
    expect(post.mock.calls.map(([id]) => id)).toEqual(['citic', 'card', 'ccb'])
  })

  it('lists each account with its digits, a numeric field and the debt label for cards', () => {
    const { html, text } = render(<BalanceCard accounts={[wallet, card]} />, [])
    expect(text).toContain('填写当前余额')
    expect(text).toContain('招行信用卡 · 8848 我当前欠款（元）')
    expect(text).toContain('余额宝 我当前余额（元）')
    expect(html.match(/inputMode="decimal"/gi)).toHaveLength(2)
    expect(html.match(/type="submit"/g)).toHaveLength(1)
  })
})

it('asks for what 余额宝 shows, and says how many funds 支付宝基金 holds', () => {
  for (const id of ['alipay-balance', 'alipay-balance:2']) {
    const { text } = render(<BalanceDialog account={pick(id)} close={() => {}} />, [])
    expect(text).toContain('更新余额 · 余额宝')
    expect(text).toContain('填写余额宝现在显示的金额。')
  }
  expect(render(<BalanceDialog account={bank} close={() => {}} />, []).text).toContain('填写银行或支付应用里现在显示的余额。')
  expect(accountsPage(pick('alipay-invest')).text).toContain('支付宝基金 我3 只基金 · 明细在投资页')
  expect(accountsPage(pick('alipay-invest', { fundCount: 0 })).text).toContain('没有持有基金 · 明细在投资页')
  expect(accountsPage(pick('broker-fund')).text).not.toContain('明细在投资页')
})

describe('accounts without a balance', () => {
  it('shows 未填余额 instead of the sum of imported rows, with the form on top and flows kept', () => {
    const { html, text } = accountsPage(wallet, bank)
    expect(text.indexOf('填写当前余额')).toBeLessThan(text.indexOf('净资产'))
    expect(text).toContain('未填余额更新余额')
    expect(text).toContain('还没有实际余额')
    expect(text).toContain('本月流入')
    // Only the chart still uses the sum.
    expect(html.replace(/<figure.*?<\/figure>/gs, '')).not.toContain('−¥987.65')
    expect(text).not.toContain('月末余额核对')
  })

  it('hides the form once all are filled and offers 更新余额 except for investments', () => {
    const filled = accountsPage(bank).text
    expect(filled).toContain('更新余额')
    expect(filled).not.toContain('填写当前余额')
    expect(filled).not.toContain('未填余额')
    expect(accountsPage(pick('alipay-invest')).text).not.toContain('更新余额')
  })

  it('shows earlier months as normal numbers when rows tell them and as unknown otherwise', () => {
    const first = { balanceSince: '2027-01-05' }
    const known = accountsPage({ ...bank, ...first }).text
    expect(known).toContain('¥52,000.00')
    expect(known).not.toContain('无当月余额')
    const unknown = accountsPage({ ...bank, ...first, balance: { cents: null, partial: true, reasons: ['unverified_account'] } }).text
    expect(unknown).toContain('无当月余额更新余额')
    expect(accountsPage({ ...bank, ...first, currency: 'USD' }).text).toContain('无当月余额')
  })

  it('shows a move between two pockets of one account without a sign, also on the page of the account', () => {
    const leg = (amountCents: number, accountId = 'alipay-balance') => ({ accountId, account: { id: accountId, name: '余额宝', kind: 'wallet', mode: 'auto' }, amountCents, currency: 'CNY', effectiveAt: '2026-12-01' })
    const entry = { ...overview.recent[0]!, kind: 'transfer', state: 'posted', amountCents: 1700, currency: 'CNY' }
    const text = (postings: ReturnType<typeof leg>[], account?: string) => render(<EntryAmount entry={{ ...entry, postings }} account={account} />, []).text
    expect(text([leg(-1700), leg(1700)])).toBe('¥17.00')
    expect(text([leg(-1700), leg(1700)], 'alipay-balance')).toBe('¥17.00')
    expect(text([leg(-1700), leg(1700, 'bank')], 'bank')).toBe('+¥17.00')
  })

  it('says on 账户 how net worth adds up, with money on its way and rows of accounts without a balance', () => {
    const sum = (onTheWayCents: number, unfilledCents: number) => render(<NetWorthSum {...accountOverview.netWorth} {...{ onTheWayCents, unfilledCents }} />, []).text
    expect(sum(0, 0)).toBe('净资产 = 下面各账户相加')
    expect(sum(123456, 0)).toBe('净资产 = 下面各账户相加 + 在途 ¥1,234.56')
    expect(sum(-5, -98765)).toBe('净资产 = 下面各账户相加 − 在途 ¥0.05 − 没填余额账户的流水 ¥987.65')
    expect(accountsPage(bank).text).toContain('净资产 = 下面各账户相加')
  })

  it('names the missing accounts on 总览 and shows one line with a link', () => {
    const data: Overview = { ...overview, netWorth: { ...overview.netWorth, total: partial(100) },
      accountGroups: overview.accountGroups.map(group => group.group === 'platform' ? { ...group, missingBalances: ['余额宝', '零钱'] } : group) }
    vi.stubGlobal('location', { pathname: '/', search: '' })
    const { html, text } = render(<OverviewPage />, [[['overview', 'month', '2026-12'], data]])
    vi.unstubAllGlobals()
    expect(text.match(/还有 2 个账户没填余额/g)).toHaveLength(1)
    expect(text).toContain('余额宝、零钱 没填余额，在「账户」填写')
    expect(html).toContain('href="/accounts">在「账户」填写')
  })

  it('shows one line on 待处理, also when nothing else is waiting, and none when all are filled', () => {
    const inbox = (...items: AccountSummary[]) => render(<Inbox />, [[['inbox'], []], [['accounts'], list(...items)]]).text
    expect(inbox(wallet, card, bank)).toContain('还有 2 个账户没填余额。去「账户」填写')
    expect(inbox(wallet, card, bank)).toContain('没有待处理事项。')
    expect(inbox(bank, pick('alipay-invest'))).not.toContain('没填余额')
  })
})

describe('two people', () => {
  const at = (path: string) => vi.stubGlobal('location', { pathname: path.split('?')[0], search: path.includes('?') ? '?' + path.split('?')[1] : '' })
  afterEach(() => { vi.unstubAllGlobals() })
  const page = (path: string, view: AccountsOverview) => {
    at(path)
    const person = new URLSearchParams(path.split('?')[1]).get('person')
    return render(<Router><AccountsPage /></Router>, [[['accounts', '2026-12', ...(person ? [person] : [])], view]])
  }

  it('shows the accounts and sums of the chosen person', () => {
    const all = page('/accounts', accountOverview)
    expect(all.html).toMatch(/aria-label="谁的账户"><button type="button" aria-pressed="true">全部<\/button><button type="button" aria-pressed="false">我<\/button><button type="button" aria-pressed="false">小林</)
    for (const name of ['余额宝 我', '余额宝 小林']) expect(all.text).toContain(name)
    expect(all.text).toContain('净资产 = 下面各账户相加 + 在途')
    const second = page('/accounts?person=2', overviewOf('2'))
    expect(second.html).toContain('aria-pressed="true">小林<')
    expect(second.text).toContain('花呗/信用购 小林')
    expect(second.text).not.toContain('工商银行')
    expect(second.text).not.toContain('在途')
    expect(second.html).toContain('?month=2026-12&amp;person=2')
    const sums = [overviewOf('1'), overviewOf('2')].reduce((sum, view) => sum + view.netWorth.value.cents!, 0)
    expect(sums + accountOverview.netWorth.onTheWayCents).toBe(accountOverview.netWorth.value.cents)
  })

  it('looks as before with one person', () => {
    const one = JSON.parse(JSON.stringify(accountOverview, (key, value) => ['person', 'people'].includes(key) ? undefined : value)) as AccountsOverview
    const { html, text } = page('/accounts', one)
    expect(html).not.toContain('谁的账户')
    expect(text).not.toMatch(/小林|余额宝 我/)
  })
})
