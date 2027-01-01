import { snapshotTime } from '../modules/metrics/ledger'
import { setHidden } from '../modules/hidden/hidden'
import { MetricsService } from '../modules/metrics/metrics.service'
import { csv, row } from './fixtures.test-helper'
import { csvBytes, yuan } from './providers/sample.test-helper'
import { alipay, type Booked, type Books, books, cibFile, citic, type File, icbc, jdFile, mtFile, orders, wechat } from './statements.test-helper'

// Every kind of answer against every kind of file that can have the same money. None may overrule the answer or count beside it unasked.
jest.setTimeout(120_000)

const day = '2026-01-10'
const cents = 300_000
const cibId = 'bank:兴业银行:1357'
const citicId = 'bank:中信银行:4321'
const cmbId = 'bank:招商银行:5500'
const icbcId = 'bank:工商银行:9876'
const cibCard = '兴业银行储蓄卡(1357)'
const icbcCard = '工商银行储蓄卡(9876)'

const bank = (name = '示例公司', type = '快捷支付', amount = -cents) => cibFile('CNY', ['2026-01-02', '示例店', -100], [day, name, amount, type])
const otherBank = (name = '示例公司', type = '消费', amount = -cents) => icbc([day, name, amount, type])
const bill = (name = '示例公司', amount = -cents) => citic(['2026-01-02', '示例店', -100], [day, name, amount])
const dollars = (...more: Booked[]) => cibFile('HKD', ['2026-01-11', '示例银行', 340_000, '结汇'], ...more)
const byWechat = (method = cibCard, more: Parameters<typeof wechat>[0] = {}) => wechat({ date: `${day} 10:00:03`, label: '示例公司', amount: yuan(cents), method, ...more })
const byAlipay = (method = cibCard, label = '示例公司', [type, text, direction] = ['日用百货', '示例商品', '支出']) =>
  alipay([`${day} 10:00:03`, type, label, '', text, direction, yuan(cents), method, '交易成功', 'a1', '', ''])
const byJd = (paid = cibCard, more: Partial<Parameters<typeof jdFile>[0]> = {}) => jdFile({ goods: '示例电器', day, cents, paid, order: '300000000001', ...more })
const byMeituan = (paid = cibCard, more: Partial<Parameters<typeof mtFile>[0]> = {}) => mtFile({ title: '示例电器', day, cents, paid, order: '400000000001', ...more })
/** The debit card of 招商银行 5500, whose files print no number. */
function cmb(...rows: Booked[]): File {
  let balance = 1_000_000
  return ['records.csv', csvBytes([['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要'],
    ...[['2026-01-02', '示例店', -100] as Booked, ...rows.length ? [...rows, ['2026-01-25', '示例店', -100] as Booked] : []].map(([date, name, amount, type = '快捷支付']) => [date, 'CNY', yuan(amount), yuan(balance += amount), type, name, ''])])]
}
const topUp = byWechat(cibCard, { kind: '零钱充值', label: '/', detail: '/', direction: '/', status: '充值完成' })
const toYuebao = byAlipay(cibCard, '示例账户', ['投资理财', '余额宝-单次转入', '不计收支'])
const baitiao = byJd(cibCard, { shop: '京东金融', goods: '白条还款', way: '不计收支' })
const yuefu = byMeituan(cibCard, { type: '还款', title: '【美团月付】主动还款' })

async function add(self: Books, ...files: File[]) {
  for (const file of files) {
    await self.add(file).catch(() => undefined)
    for (const { id } of await self.cards.list()) {
      if ((await self.db.account.count({ where: { id: cmbId } }))) await self.cards.act(id, { action: 'card:5500' })
      else for (const input of [{ action: 'digits', value: '5500' }, { action: 'new:5500' }]) await self.cards.act(id, input)
    }
  }
}
const act = async (self: Books, action: string, value?: string) => {
  const item = (await self.inbox.list()).find(item => item.transactions.some(entry => entry.amountCents === cents) && item.actions.some(other => other.id === action))
  if (!item) throw new Error(`Nothing to answer with ${action}`)
  await self.inbox.act(item.id, { action, ...value && { value } })
}
const idOf = async (self: Books, source: string, amount = cents) => (await self.db.transaction.findFirstOrThrow({ where: { amountCents: amount, sourceRecord: { source: { startsWith: source } } } })).id
const choose = (account: string) => (self: Books) => act(self, 'funding_account', account)

/** The same row once more, now with a card. */
const newer = (label: string): File => ['wechat.csv', csv([row({ id: 'w0', date: `${day} 10:00:03`, label, amount: yuan(cents), method: icbcCard })], { exportAt: '2026-08-01 08:00:00' })]
const shopName = '京东支付-京东商城'
const refund = citic(['2026-01-12', '示例公司', 100_000])
/** Everything that can be the payment of a purchase. */
const payments = (name: string, wallet = '示例公司', method = cibCard) => ({
  'other bank': otherBank(name), bill: bill(name), WeChat: byWechat(method, { label: wallet }), Alipay: byAlipay(method, wallet), JD: byJd(method), Meituan: byMeituan(method), 'foreign account': dollars(),
})
const moves = { 'other bank': cmb([day, '测试甲', cents, '转账汇款']), bill: bill('还款', cents), WeChat: topUp, Alipay: toYuebao, JD: baitiao, Meituan: yuefu, 'foreign account': dollars() }

/** The other side of a repayment that a bill lists. */
const payers = { 'the right bank': cibFile('CNY', ['2026-01-02', '示例店', -100], [day, '信用卡还款', -cents, '信用卡还款'], ['2026-01-12', '示例店', -100]), 'other bank': otherBank('信用卡还款', '信用卡还款'), bill: bill('还款', cents),
  WeChat: byWechat(icbcCard, { kind: '信用卡还款', label: '中信银行(4321)还款', detail: '/', direction: '/' }), Alipay: byAlipay(icbcCard, '中信银行', ['信用借还', '信用卡还款', '不计收支']), JD: baitiao, Meituan: yuefu, 'foreign account': dollars() }

/** start: what counts after the answer. then: what counts after each file, as short() says it. */
type Answer = { files: File[]; give: (self: Books) => Promise<unknown>; later: Record<string, File>; start: string; then: Record<string, string> }
const answers: Record<string, Answer> = {
  '是自己换汇': { files: [bank(), dollars()], give: self => act(self, 'exchange'), later: { ...payments('示例公司'), 'foreign account': dollars(['2026-01-12', '示例银行', 340_000, '结汇']) },
    start: '1 0', then: { 'other bank': '3001 0', bill: '3002 0', WeChat: '3001 0 answer', Alipay: '3001 0 answer', JD: '3001 0 answer', Meituan: '3001 0 answer', 'foreign account': '1 0 unknown_transfer_counterpart' } },
  '不是换汇': { files: [bank(), dollars()], give: self => act(self, 'no_exchange'), later: { ...payments('示例公司'), 'foreign account': dollars(['2026-01-12', '示例银行', 340_000, '结汇']) },
    start: '3001 0 unknown_transfer_counterpart', then: { 'other bank': '6001 0 possible_exchange unknown_transfer_counterpart', bill: '6002 0 unknown_transfer_counterpart', WeChat: '3001 0 unknown_transfer_counterpart', Alipay: '3001 0 unknown_transfer_counterpart', JD: '3001 0 possible_same_payment unknown_transfer_counterpart', Meituan: '3001 0 possible_same_payment unknown_transfer_counterpart', 'foreign account': '3001 0 possible_exchange unknown_transfer_counterpart unknown_transfer_counterpart' } },
  'an order 是另一笔': { files: [byJd(), bank()], give: self => act(self, 'captured'), later: { ...payments(shopName, '京东商城') },
    start: '6001 0', then: { 'other bank': '9001 0', bill: '9002 0', WeChat: '6001 0 answer', Alipay: '6001 0 answer', JD: '6001 0', Meituan: '6001 0 possible_same_payment', 'foreign account': '6001 0 possible_exchange unknown_transfer_counterpart' } },
  'an order 是同一笔，不再记': { files: [byJd(), bank()], give: self => act(self, 'not_charged'), later: payments(shopName, '京东商城'),
    start: '3001 0', then: { 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0', Meituan: '3001 0 possible_same_payment', 'foreign account': '3001 0 possible_exchange unknown_transfer_counterpart' } },
  'joined by hand': { files: [byJd(), bank()], give: async self => self.merge(await idOf(self, 'jd'), await idOf(self, 'cib')), later: payments(shopName, '京东商城'),
    start: '3001 0', then: { 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0', Meituan: '6001 0', 'foreign account': '3001 0 unknown_transfer_counterpart' } },
  'taken apart': { files: [byJd(), bank(shopName)], give: async self => self.part(await idOf(self, 'cib'), await idOf(self, 'jd')), later: payments(shopName, '京东商城'),
    start: '6001 0', then: { 'other bank': '9001 0', bill: '9002 0', WeChat: '6001 0', Alipay: '6001 0', JD: '6001 0', Meituan: '6001 0 possible_same_payment', 'foreign account': '6001 0 possible_exchange unknown_transfer_counterpart' } },
  '标为已扣款': { files: [byWechat(cibCard, { status: '示例状态', label: '京东商城' })], give: self => act(self, 'captured'), later: { bank: bank('财付通-京东商城'), ...payments('财付通-京东商城', '京东商城') },
    start: '3000 0', then: { bank: '3001 0', 'other bank': '6000 0', bill: '6001 0', WeChat: '3000 0', Alipay: '3000 0', JD: '3000 0', Meituan: '3000 0 possible_same_payment', 'foreign account': '3000 0 unknown_transfer_counterpart' } },
  '标为未扣款': { files: [byWechat(cibCard, { status: '示例状态', label: '京东商城' })], give: self => act(self, 'not_charged'), later: { bank: bank('财付通-京东商城'), ...payments('财付通-京东商城', '京东商城') },
    start: '0 0', then: { bank: '3001 0', 'other bank': '3000 0', bill: '3001 0', WeChat: '0 0', Alipay: '3000 0', JD: '0 0 possible_same_payment', Meituan: '0 0 possible_same_payment', 'foreign account': '0 0 unknown_transfer_counterpart' } },
  'a family card 不计入账本': { files: [byWechat('亲情卡', { label: '京东商城' })], give: self => act(self, 'not_charged'), later: { bank: bank('财付通-京东商城'), ...payments('财付通-京东商城', '京东商城'), 'JD, paid through WeChat': byJd('微信支付') },
    start: '0 0', then: { bank: '3001 0', 'other bank': '3000 0', bill: '3001 0', WeChat: '0 0', Alipay: '3000 0', JD: '0 0 possible_same_payment', Meituan: '0 0 possible_same_payment', 'foreign account': '0 0 unknown_transfer_counterpart', 'JD, paid through WeChat': '0 0' } },
  'the account of a family card': { files: [cibFile('CNY', ['2026-01-02', '示例店', -100]), byWechat('亲情卡')], give: choose(cibId), later: { ...payments('财付通-示例公司', '示例公司', icbcCard), 'a newer export': newer('示例公司') },
    start: '3001 0', then: { 'other bank': '6001 0 answer', bill: '6002 0 answer', WeChat: '1 0 conflicting_export_details', Alipay: '6001 0', JD: '6001 0', Meituan: '6001 0', 'foreign account': '3001 0 unknown_transfer_counterpart', 'a newer export': '3001 0' } },
  'the account of a wallet payment': { files: [cibFile('CNY', ['2026-01-02', '示例店', -100]), byWechat('/', { label: '京东商城' })], give: choose(cibId), later: { bank: bank('财付通-京东商城'), ...payments('财付通-京东商城', '京东商城', icbcCard), 'a newer export': newer('京东商城') },
    start: '3001 0', then: { bank: '3001 0', 'other bank': '6001 0 answer', bill: '6002 0 answer', WeChat: '1 0 conflicting_export_details', Alipay: '6001 0', JD: '6001 0 answer', Meituan: '6001 0', 'foreign account': '3001 0 unknown_transfer_counterpart', 'a newer export': '3001 0' } },
  'the account of an order': { files: [cibFile('CNY', ['2026-01-02', '示例店', -100]), byJd('')], give: choose(cibId), later: { bank: bank(shopName), ...payments(shopName, '京东商城', icbcCard) },
    start: '3001 0', then: { bank: '3001 0', 'other bank': '6001 0 answer', bill: '6002 0 answer', WeChat: '6001 0 answer', Alipay: '6001 0 answer', JD: '3001 0', Meituan: '6001 0', 'foreign account': '3001 0 unknown_transfer_counterpart' } },
  'the other account of a transfer, a card': { files: [citic(['2026-01-02', '示例店', -100]), bank('测试甲', '转账汇款')], give: choose(citicId), later: moves,
    start: '2 0', then: { 'other bank': '4 3000 answer', bill: '2 0', WeChat: '2 0 answer', Alipay: '2 0 answer', JD: '2 0 answer', Meituan: '2 0 answer', 'foreign account': '2 0 unknown_transfer_counterpart' } },
  'the other account of a transfer, a bank': { files: [cmb(), bank('测试甲', '转账汇款')], give: choose(cmbId), later: moves,
    start: '2 0', then: { 'other bank': '3 3000 answer', bill: '3 0 unknown_transfer_counterpart', WeChat: '2 0 answer', Alipay: '2 0 answer', JD: '2 0 answer', Meituan: '2 0 answer', 'foreign account': '2 0 unknown_transfer_counterpart' } },
  'the purchase of a refund': { files: [bank(), refund], give: async self => self.correct(await idOf(self, 'citic', 100_000), 'parent', await idOf(self, 'cib')), later: { ...payments('示例公司'), bill: citic([day, '示例公司', -cents], ['2026-01-12', '示例公司', 100_000]) },
    start: '2001 0', then: { 'other bank': '5001 0', bill: '5001 0', WeChat: '2001 0', Alipay: '2001 0', JD: '2001 0 possible_same_payment', Meituan: '2001 0 possible_same_payment', 'foreign account': '2001 0 possible_exchange unknown_transfer_counterpart' } },
  'hidden': { files: [bank()], give: async self => setHidden(self.db, await idOf(self, 'cib'), true, false), later: payments('财付通-示例公司'),
    start: '3001 0', then: { 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0 possible_same_payment', Meituan: '3001 0 possible_same_payment', 'foreign account': '3001 0 unknown_transfer_counterpart' } },
  'a category and a note': { files: [bank()], give: async self => self.note(await idOf(self, 'cib')), later: payments('财付通-示例公司'),
    start: '3001 0', then: { 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0 possible_same_payment', Meituan: '3001 0 possible_same_payment', 'foreign account': '3001 0 possible_exchange unknown_transfer_counterpart' } },
  'added by hand': { files: [cibFile('CNY', ['2026-01-02', '示例店', -100])], give: self => self.addByHand(cibId, day, cents), later: { bank: bank(), ...payments('示例公司') },
    start: '3001 0', then: { bank: '3001 0', 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0', Meituan: '3001 0', 'foreign account': '3001 0 unknown_transfer_counterpart' } },
  'an instalment of a loan': { files: [bank()], give: self => instalment(self, 'loan'), later: { ...payments('示例公司'), 'JD, an order': byJd(), JD: baitiao, Meituan: yuefu },
    start: '3001 0', then: { 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0 possible_same_payment', Meituan: '3001 0 possible_same_payment', 'foreign account': '3001 0 possible_exchange unknown_transfer_counterpart', 'JD, an order': '3001 0 possible_same_payment' } },
  'no instalment of a loan': { files: [bank()], give: self => instalment(self, null), later: { ...payments('示例公司'), 'JD, an order': byJd(), JD: baitiao, Meituan: yuefu },
    start: '3001 0', then: { 'other bank': '6001 0', bill: '6002 0', WeChat: '3001 0', Alipay: '3001 0', JD: '3001 0 possible_same_payment', Meituan: '3001 0 possible_same_payment', 'foreign account': '3001 0 possible_exchange unknown_transfer_counterpart', 'JD, an order': '3001 0 possible_same_payment' } },
  'the account of a repayment on a bill': { files: [cibFile('CNY', ['2026-01-02', '示例店', -100]), bill('还款', cents)], give: choose(cibId), later: payers,
    start: '2 0', then: { 'the right bank': '3 0', 'other bank': '2 0 unknown_transfer_counterpart', bill: '2 0', WeChat: '2 0 answer', Alipay: '2 0 answer', JD: '2 0', Meituan: '2 0', 'foreign account': '2 0 unknown_transfer_counterpart' } },
  'a repayment on a bill, 不在账本里的账户': { files: [bill('还款', cents)], give: self => act(self, 'outside_account'), later: payers,
    start: '1 0', then: { 'the right bank': '3 0 answer', 'other bank': '1 0 answer', bill: '1 0', WeChat: '1 0 answer', Alipay: '1 0 answer', JD: '1 0', Meituan: '1 0', 'foreign account': '1 0 unknown_transfer_counterpart' } },
  '不在账本里的账户': { files: [bank('测试甲', '转账汇款')], give: self => act(self, 'outside_account'), later: moves,
    start: '1 0', then: { 'other bank': '3 3000 answer', bill: '2 0 unknown_transfer_counterpart', WeChat: '1 0 answer', Alipay: '1 0 answer', JD: '1 0 possible_same_payment', Meituan: '1 0 possible_same_payment', 'foreign account': '1 0 unknown_transfer_counterpart' } },
}

/** The owner says whether the payment is an instalment of the loan that the books have since 2026-01-01. */
async function instalment(self: Books, loanId: string | null) {
  const transactionId = await idOf(self, 'cib')
  await self.db.account.create({ data: { id: 'loan', name: '示例车贷', kind: 'liability', dashboardGroup: 'loan', mode: 'manual', personId: 1 } })
  await self.db.loan.create({ data: { accountId: 'loan', dueDay: 10, converted: false } })
  await self.db.balanceSnapshot.create({ data: { id: 'loan', accountId: 'loan', balanceCents: -10_000_000n, effectiveAt: snapshotTime('2026-01-01') } })
  await self.db.loanChoice.create({ data: { transactionId, loanId } })
  await self.add(cibFile('CNY', ['2026-01-02', '示例店', -100]))
}

/** What counts, and the questions: "answer" for one that repeats what the owner answered. */
async function short(self: Books) {
  const { spent, income, open } = await self.result()
  return `${spent! / 100} ${income! / 100} ${open.map(text => text.startsWith('你') ? 'answer' : text.split(' ')[0]).join(' ')}`.trim()
}
/** What the owner said, and what they joined or took apart. */
const said = async ({ db }: Books) => [
  ...(await db.ownerCorrection.findMany({ where: { NOT: { field: { startsWith: 'other_payment:' } } } })).map(item => `${item.eventId} ${item.field} ${item.value}`),
  ...(await db.matchDecision.findMany({ where: { status: { not: 'auto' } } })).map(item => `${item.status} ${item.loserId}`),
  ...(await db.loanChoice.findMany()).map(item => `loan ${item.transactionId} ${item.loanId}`),
  ...(await db.hiddenTransaction.findMany({ where: { hiddenAt: { not: null } } })).map(item => `hidden ${item.transactionId}`),
]
const partial = async ({ db }: Books) => (await new MetricsService(db).read()).totals({ from: '2026-01-01', to: '2026-01-31' }).expense.reasons

test('the table has every kind of file for every kind of answer', () => {
  for (const [name, { later, then }] of Object.entries(answers)) {
    expect([name, Object.keys(later).sort()]).toEqual([name, Object.keys(then).sort()])
    expect([name, Object.keys(moves).filter(kind => !later[kind])]).toEqual([name, []])
  }
})

describe.each(Object.entries(answers))('%s', (_, { files, give, start, later, then }) => {
  test.each(Object.keys(later))('and then %s', async kind => {
    const self = await books()
    await add(self, ...files)
    await give(self)
    const [held, first] = [await said(self), await short(self)]
    await add(self, later[kind])
    expect([first, await short(self)]).toEqual([start, then[kind]])
    const now = await short(self)
    for (const more of [[later[kind]], files, [later[kind]]]) {
      expect(await said(self)).toEqual(expect.arrayContaining(held))
      if (now.includes('answer')) expect(await partial(self)).toContain('unresolved_rows')
      await add(self, ...more)
      expect(await short(self)).toBe(now)
    }
  })
})

describe('what the owner leaves out stays out, although the shop lists it', () => {
  const label = '京东商城'
  test.each([
    ['a family card', byWechat('亲情卡', { label }), byJd('微信支付'), '0 0'],
    ['a family card, and the shop names a card', byWechat('亲情卡', { label }), byJd(cibCard), '0 0 possible_same_payment'],
    ['a payment that was not charged', byWechat('/', { label, status: '示例状态' }), byJd('微信支付'), '0 0'],
    ['a family card at a shop that is not named', byWechat('亲情卡', { label: '示例公司' }), byJd(cibCard), '0 0 possible_same_payment'],
    ['a family card on another day', byWechat('亲情卡', { label, date: '2026-01-20 10:00:03' }), byJd('微信支付'), '3000 0 unknown_funding_account'],
  ])('%s', async (_, wallet, shop, expected) => {
    for (const files of [[wallet, shop], [shop, wallet]]) {
      const self = await books(...files)
      await act(self, 'not_charged')
      const early = await books(files[0])
      if (files[0] === wallet) await act(early, 'not_charged')
      await early.add(files[1])
      if (files[0] === shop) await act(early, 'not_charged')
      for (const one of [self, early]) for (const more of [[], files, files]) {
        await one.add(...more)
        expect(await short(one)).toBe(expected)
      }
      if (!expected.includes('same')) continue
      await act(self, 'not_charged')
      expect(await short(self)).toBe('0 0')
      await act(early, 'captured')
      expect(await short(early)).toBe('3000 0')
      await early.add(...files)
      expect(await short(early)).toBe('3000 0')
    }
  })
})

describe('the account that the owner chose holds until they change it', () => {
  const small = cibFile('CNY', ['2026-01-02', '示例店', -100])
  const shop = '京东商城'
  const other = (file: File): File => [file[0].replace('.', ' 2.'), /csv$/.test(file[0]) ? Buffer.concat([file[1], Buffer.from('\r\n')]) : file[1]]
  const both = '现在两笔都先照原样记着。'
  const from = (file: string, name: string) => `你选过这笔是从「兴业银行 1357」付的。但「${file}」里，「${name}」有同样金额的一笔，可能是同一笔钱。${both}`
  const moved = bank('测试甲', '转账汇款')
  const paidByIcbc = { spent: 300_100, income: 0, accounts: { [cibId]: -100, [icbcId]: -cents }, open: [] }
  const paidByBill = { spent: 300_200, income: 0, accounts: { [cibId]: -100, [citicId]: -cents - 100 }, open: [] }
  /** linked: without an answer the ledger joins the two by itself. one: what is left when they are the same money. own: a bank row that confirms the answer. asks: what the other row still asks when it is another payment. */
  type Case = { files: [File, File]; account?: string; late: File; linked?: boolean; detail: string; kept: object; one: object; own?: File; asks?: string }
  const cases: Record<string, Case> = {
    'a wallet payment that another bank has': { files: [small, byWechat('/', { label: shop })], account: cibId, late: otherBank(`财付通-${shop}`), detail: from('hisdetail.csv', '工商银行 9876'), kept: { spent: 600_100 }, one: paidByIcbc, own: bank(`财付通-${shop}`) },
    'a wallet payment that a card bill has': { files: [small, byAlipay('')], account: cibId, late: bill('支付宝-示例公司'), detail: from('账单.xls', '中信银行 4321'), kept: { spent: 600_200 }, one: paidByBill, own: bank('支付宝-示例公司') },
    'a wallet payment that the shop lists with another card': { files: [small, byWechat('/', { label: shop })], account: cibId, late: byJd(icbcCard), detail: from('京东.csv', '工商银行 9876'), kept: { spent: 600_100 }, one: paidByIcbc, own: bank(`财付通-${shop}`) },
    'an order that another bank has': { files: [small, byJd('')], account: cibId, late: otherBank(shopName), linked: true, detail: from('hisdetail.csv', '工商银行 9876'), kept: { spent: 600_100 }, one: paidByIcbc, own: bank(shopName) },
    'an order that a card bill has': { files: [small, byJd('')], account: cibId, late: bill(shopName), linked: true, detail: from('账单.xls', '中信银行 4321'), kept: { spent: 600_200 }, one: paidByBill, own: bank(shopName) },
    'an order that a wallet has': { files: [small, byJd('')], account: cibId, late: byWechat(icbcCard, { label: shop }), linked: true, detail: from('wechat.csv', '工商银行 9876'), kept: { spent: 600_100 }, one: paidByIcbc, own: bank(shopName) },
    'a transfer that a wallet has': { files: [citic(['2026-01-02', '示例店', -100]), moved], account: citicId, late: topUp, linked: true, kept: { spent: 200, accounts: { [cibId]: -2 * cents - 100, [citicId]: cents - 100, 'wechat-balance': cents } },
      detail: `你选过这笔钱的另一边是「中信银行 4321」。但「wechat.csv」里，「微信零钱」有同样金额的一笔，可能是同一笔钱。${both}`, one: { spent: 200, income: 0, accounts: { [cibId]: -cents - 100, [citicId]: -100, 'wechat-balance': cents }, open: [] }, own: bill('还款', cents) },
    'a transfer that a shop has': { files: [citic(['2026-01-02', '示例店', -100]), moved], account: citicId, late: baitiao, kept: { spent: 200, accounts: { [cibId]: -2 * cents - 100, [citicId]: cents - 100, 'jd-baitiao': cents } },
      detail: `你选过这笔钱的另一边是「中信银行 4321」。但「京东.csv」里，「京东白条」有同样金额的一笔，可能是同一笔钱。${both}`, one: { spent: 200, income: 0, accounts: { [cibId]: -cents - 100, [citicId]: -100, 'jd-baitiao': cents }, open: [] }, own: bill('还款', cents) },
    'a transfer whose other bank takes it for money of a person': { files: [cmb(), moved], account: cmbId, late: cmb([day, '测试甲', cents, '转账汇款']), kept: { spent: 300, income: cents, accounts: { [cibId]: -cents - 100, [cmbId]: 2 * cents - 200 } },
      detail: `你选过这笔钱的另一边是「招商银行 5500」。「records.csv」里，这个账户有同样金额的一笔，可能就是它。${both}`, one: { spent: 300, income: 0, accounts: { [cibId]: -cents - 100, [cmbId]: cents - 200 }, open: [] } },
    'a transfer to an account that was not in the books': { files: [small, moved], late: cmb([day, '测试甲', cents, '转账汇款']), kept: { spent: 300, income: cents, accounts: { [cibId]: -cents - 100, [cmbId]: cents - 200, 'in-transit': cents } },
      detail: `你回答过，这笔钱的另一边是「不在账本里的账户」。但「records.csv」里，「招商银行 5500」有同样金额的一笔，可能是同一笔钱。${both}`, one: { spent: 300, income: 0, accounts: { [cibId]: -cents - 100, [cmbId]: cents - 200 }, open: [] } },
    'a transfer out of the books that a wallet has': { files: [small, moved], late: topUp, linked: true,
      detail: `你回答过，这笔钱的另一边是「不在账本里的账户」。但「wechat.csv」里，「微信零钱」有同样金额的一笔，可能是同一笔钱。${both}`, kept: { spent: 100, accounts: { [cibId]: -2 * cents - 100, 'wechat-balance': cents } }, one: { spent: 100, income: 0, accounts: { [cibId]: -cents - 100, 'wechat-balance': cents }, open: [] } },
    'a repayment out of the books that a bill has': { files: [small, bank('信用卡还款', '信用卡还款')], late: bill('还款', cents), linked: true, asks: `unknown_transfer_counterpart ${cents}`,
      detail: `你回答过，这笔钱的另一边是「不在账本里的账户」。但「账单.xls」里，「中信银行 4321」有同样金额的一笔，可能是同一笔钱。${both}`, kept: { spent: 200 }, one: { spent: 200, income: 0, accounts: { [cibId]: -cents - 100, [citicId]: cents - 100 }, open: [] } },
    'a transfer out of the books that another own bank has': { files: [small, bank('本人', '转账汇款')], late: cmb([day, '本人', cents, '转账汇款']),
      detail: `你回答过，这笔钱的另一边是「不在账本里的账户」。但「records.csv」里，「招商银行 5500」有同样金额的一笔，可能是同一笔钱。${both}`, kept: { spent: 300 }, one: { spent: 300, income: 0, accounts: { [cibId]: -cents - 100, [cmbId]: cents - 200 }, open: [] } },
  }
  const asked = async (self: Books) => (await self.inbox.list()).filter(item => item.detail.startsWith('你'))
  const chosen = ({ db }: Books) => db.ownerCorrection.findMany({ where: { field: { in: ['account', 'counterpart'] } }, select: { eventId: true, field: true, value: true } })

  describe.each(Object.entries(cases))('%s', (_, { files, account, late, linked = false, detail, kept, one, own, asks }) => {
    /** Uploads the files and answers as soon as the ledger asks and the account is there. */
    async function answered(list: File[]) {
      const self = await books()
      for (const file of list) {
        await add(self, file)
        const action = account ? 'funding_account' : 'outside_account'
        const open = (await self.inbox.list()).some(item => !item.detail.startsWith('你') && item.transactions[0]?.amountCents === cents && item.actions.some(other => other.id === action))
        if (open && !(await chosen(self)).length && (!account || await self.db.account.count({ where: { id: account } }))) await act(self, action, account)
      }
      return self
    }

    test('every order of the files asks once, or never if the two were joined before', async () => {
      for (const order of orders([...files, late])) {
        const self = await answered(order)
        // The row of a bill asks for its other side too, so it can have the answer first.
        const known = linked && account && order[2] !== files[1] && order[2] === files[0] || linked && !asks && order.indexOf(late) < order.indexOf(files[1])
        for (const more of [[], order, order.map(other)]) {
          await add(self, ...more)
          expect([(await asked(self)).length, (await chosen(self)).length]).toEqual(known ? [0, 0] : [1, 1])
          expect(await self.result()).toMatchObject(known ? one : kept)
        }
      }
    })

    test('the question names the file, the account and both rows, and the month is incomplete', async () => {
      const self = await answered([...files, late])
      const [item, ...more] = await asked(self)
      expect(more).toEqual([])
      expect(item).toMatchObject({ type: 'unresolved', month: '2026-01', detail })
      expect(item.transactions.map(row => row.amountCents)).toEqual([cents, cents])
      expect(item.actions.map(({ id, label }) => [id, label])).toEqual([['captured', '是两笔，以后不再问'], ['not_charged', '是同一笔，只记一笔']])
      expect(await partial(self)).toContain('unresolved_rows')
      await expect(self.inbox.act(item.id, { action: 'funding_account', value: cibId })).rejects.toThrow('Invalid')
      await self.inbox.act(item.id, { action: 'captured' })
      expect(await partial(self)).not.toContain('unresolved_rows')
    })

    test('是两笔 keeps both for good', async () => {
      const self = await answered([...files, late])
      const [before, held] = [await self.result(), await chosen(self)]
      await act(self, 'captured')
      for (const more of [[], files, [late], [other(late)], files.map(other)]) {
        await add(self, ...more)
        expect([await self.result(), await chosen(self)]).toEqual([{ ...before, open: asks ? [asks] : [] }, held])
      }
    })

    test('是同一笔 leaves one payment where the other file has it', async () => {
      const self = await answered([...files, late])
      await act(self, 'not_charged')
      for (const more of [[], files, [late], [other(late)], files.map(other)]) {
        await add(self, ...more)
        expect(await self.result()).toEqual(one)
      }
    })

    test('with one side hidden there is no question', async () => {
      const self = await answered([...files, late])
      const before = await self.result()
      for (const { id: transactionId } of (await asked(self))[0].transactions) {
        await self.db.hiddenTransaction.create({ data: { transactionId, hiddenAt: new Date() } })
        expect([await asked(self), (await self.result()).spent]).toEqual([[], before.spent])
        await self.db.hiddenTransaction.delete({ where: { transactionId } })
        expect(await asked(self)).toHaveLength(1)
      }
    })

    if (own) test('a bank row that confirms the account explains it, before or after the question', async () => {
      for (const list of [[...files, own, late], [...files, late, own]]) {
        const self = await answered(list)
        expect([await asked(self), (await chosen(self)).length]).toEqual([[], 1])
        expect((await self.result()).open).toEqual([])
      }
    })
  })

  test.each([
    ['another amount', byJd(''), otherBank(shopName, '消费', -cents + 1)],
    ['a payment five days later', byJd(''), icbc(['2026-01-15', shopName, -cents])],
    ['another seller', byJd(''), otherBank('示例公司')],
    ['a payment through the other wallet', byWechat('/'), otherBank('支付宝-示例公司')],
    ['a payment that has its own wallet row', byWechat('/', { label: '示例店' }), byAlipay(icbcCard, '示例公司')],
  ] as const)('what is no payment of this money: %s', async (_, row, late) => {
    const self = await books(small, row)
    await act(self, 'funding_account', cibId)
    await add(self, late)
    expect([await asked(self), (await chosen(self)).length]).toEqual([[], 1])
  })

  test('an order and its wallet payment, each with an account that the owner chose, are one question', async () => {
    const self = await books(small, otherBank('示例店二', '消费', -100), byJd('', { cents, paid: '' }))
    await act(self, 'funding_account', cibId)
    await add(self, byWechat('/', { label: shop }))
    await act(self, 'funding_account', icbcId)
    expect(await asked(self)).toHaveLength(1)
    await act(self, 'not_charged')
    expect(await self.result()).toMatchObject({ spent: cents + 200, accounts: { [cibId]: -100, [icbcId]: -cents - 100 }, open: [] })
  })

  test.each(['captured', 'not_charged'])('both sides of a transfer can have the answer that the other is not in the books, and are one question: %s', async action => {
    const self = await books(small, bank('信用卡还款', '信用卡还款'), bill('还款', cents))
    for (const source of ['cib', 'citic']) await self.correct(await idOf(self, source), 'counterpart', 'outside')
    expect(await asked(self)).toHaveLength(1)
    await act(self, action)
    for (const more of [[], [bill('还款', cents)]]) {
      await add(self, ...more)
      expect([await asked(self), (await self.result()).open, (await chosen(self)).filter(item => item.field === 'counterpart').length]).toEqual([[], [], action === 'captured' ? 2 : 0])
    }
  })

  test.each(['captured', 'not_charged'])('the repayment on a bill can have the answer first: %s', async action => {
    const self = await books(small, bill('还款', cents))
    await act(self, 'outside_account')
    await add(self, cibFile('CNY', ['2026-01-02', '示例店', -100], [day, '信用卡还款', -cents, '信用卡还款'], ['2026-01-12', '示例店', -100]))
    expect(await asked(self)).toHaveLength(1)
    await act(self, action)
    expect(await self.result()).toMatchObject({ spent: 300, income: 0, accounts: { [cibId]: -cents - 200, [citicId]: cents - 100 }, open: action === 'captured' ? [`unknown_transfer_counterpart ${cents}`] : [] })
  })

  test('the file of the account that the owner chose for a repayment on a bill joins it', async () => {
    const self = await books(small, bill('还款', cents))
    await act(self, 'funding_account', cibId)
    await add(self, cibFile('CNY', ['2026-01-02', '示例店', -100], [day, '信用卡还款', -cents, '信用卡还款'], ['2026-01-12', '示例店', -100]))
    expect(await self.result()).toMatchObject({ spent: 300, income: 0, accounts: { [cibId]: -cents - 200, [citicId]: cents - 100 }, open: [] })
  })

  test('two rows that could be it are asked about at once, and 是两笔 is about both', async () => {
    const self = await books(small, byJd(''))
    await act(self, 'funding_account', cibId)
    await add(self, icbc([day, shopName, -cents], ['2026-01-11', shopName, -cents]))
    expect((await asked(self)).map(item => item.transactions.map(row => row.effectiveAt.slice(0, 10)))).toEqual([[day, day]])
    await act(self, 'captured')
    expect([await asked(self), (await self.result()).spent]).toEqual([[], 900_100])
  })

  test.each(Array.from({ length: 24 }, (_, i) => i + 1))('random files and answers, %i', async seed => {
    let state = seed
    const pick = (n: number) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return Math.floor(((state ^ state >>> 13) >>> 0) / 2 ** 32 * n) }
    const date = (n: number) => `2026-01-${String(n).padStart(2, '0')}`
    // With amounts of their own, true answers have to lead to the true books.
    const unique = seed % 2 === 0
    const paid = Array.from({ length: 6 }, (_, i) => ({ i, on: 3 + i * 3 + pick(3), cents: unique ? 10_000 + i : [10_000, 20_000][pick(2)], order: pick(2) === 0, icbc: pick(2) === 0, late: pick(3) }))
    const row = (item: typeof paid[number]): Booked => [date(item.on + item.late), item.order ? shopName : `财付通-${shop}`, -item.cents]
    // A bank prints its rows in the order of its days.
    const booked = (icbc: boolean) => paid.filter(item => item.icbc === icbc).sort((a, b) => a.on + a.late - b.on - b.late).map(row)
    const files: File[] = [cibFile('CNY', ['2026-01-02', '示例店', -100], ...booked(false)), icbc(['2026-01-02', '示例店', -100], ...booked(true)),
      wechat({ date: '2026-01-02 10:00:00', label: '示例店二', amount: '1.00', method: '零钱' }, ...paid.filter(item => !item.order).map(item => ({ date: `${date(item.on)} 10:00:00`, label: shop, amount: yuan(item.cents), method: '/' }))),
      jdFile({ goods: '示例书', day: '2026-01-02', cents: 100, paid: '京东白条', order: '300000000099' }, ...paid.filter(item => item.order).map(item => ({ goods: '示例电器', day: date(item.on), cents: item.cents, paid: '', order: `30000000010${item.i}` })))]
    const list = files.map(file => ({ file, rank: pick(1000) })).sort((a, b) => a.rank - b.rank).map(item => item.file)
    const self = await books()
    const kept = new Set<string>()
    const check = async () => {
      const rows = await self.db.transaction.findMany({ include: { postings: true, sourceRecord: true } })
      const answers = new Map((await chosen(self)).map(item => [item.eventId, item.value]))
      const bankRow = (item: typeof rows[number]) => /cib|icbc/.test(item.sourceRecord?.source ?? '')
      const expected = rows.filter(row => answers.has(row.id) && !row.mergedIntoId && row.state === 'posted' && !rows.some(other => other.mergedIntoId === row.id && bankRow(other)) && rows.some(other => {
        const payment = rows.filter(copy => copy.id === other.id || copy.mergedIntoId === other.id)
        const near = (from: number) => payment.some(copy => {
          const days = (Date.parse(copy.effectiveAt.slice(0, 10)) - Date.parse(row.effectiveAt.slice(0, 10))) / 86_400_000
          return days >= from && days <= 3
        })
        const isOrder = row.sourceRecord!.source === 'jd_shop'
        if (isOrder && rows.some(copy => copy.mergedIntoId === other.id && copy.sourceRecord!.source === 'jd_shop')) return false
        // All of them name 京东商城.
        const fits = bankRow(other) || isOrder && other.sourceRecord!.source === 'wechat'
        return fits && !other.mergedIntoId && other.state === 'posted' && other.amountCents === row.amountCents && !payment.some(copy => kept.has(`${row.id} ${copy.id}`) || kept.has(`${copy.id} ${row.id}`)) && near(isOrder ? -1 : 0) &&
          !other.postings.some(leg => leg.accountId === answers.get(row.id))
      }))
      const open = (await asked(self)).filter(item => item.detail.startsWith('你选过'))
      expect(open.map(item => item.transactions[0].id).sort()).toEqual(expected.map(item => item.id).sort())
      return open
    }
    const truth = (item: { cents: number }) => paid.find(other => other.cents === item.cents)!
    for (const file of [...list, ...list]) {
      await self.add(file)
      await check()
      for (let item; (item = (await self.inbox.list()).find(item => item.actions.some(other => other.id === 'funding_account')));) {
        const account = [cibId, icbcId][pick(2)]
        if (!await self.db.account.count({ where: { id: account } })) break
        await self.inbox.act(item.id, { action: 'funding_account', value: account })
        await check()
      }
      // A payment of the shop with another amount is near. That is asked first, and the order does not count before.
      for (let item; (item = (await self.inbox.list()).find(item => item.detail === 'possible_same_payment'));) {
        const [row] = item.transactions
        const known = await self.db.transaction.findMany({ where: { amountCents: row.amountCents, sourceRecord: { source: { not: 'jd_shop' } } } })
        const action = unique ? known.length ? 'not_charged' : 'captured' : ['not_charged', 'captured'][pick(2)]
        await self.inbox.act(item.id, { action })
        if (action === 'captured') for (const { id } of known) kept.add(`${row.id} ${id}`)
        await check()
      }
      for (let item; (item = (await check())[0]) && (unique || pick(3));) {
        const before = (await self.result()).spent!
        const [row, other] = item.transactions
        const same = unique || pick(2) === 0
        await self.inbox.act(item.id, { action: same ? 'not_charged' : 'captured' })
        if (!same) for (const { id } of await self.db.transaction.findMany({ where: { amountCents: row.amountCents } })) kept.add(`${row.id} ${id}`)
        // An order that was joined with the row can have another account than the row has now. Then it counts, and is asked about next.
        const after = [before - (same ? Number(other.amountCents) : 0), ...same && !unique ? [before] : []]
        expect(after).toContain((await self.result()).spent)
      }
    }
    const end = await self.result()
    await self.add(...files)
    expect(await self.result()).toEqual(end)
    if (!unique) return
    const sum = (icbc: boolean) => -100 - paid.filter(item => item.icbc === icbc && truth(item)).reduce((total, item) => total + item.cents, 0)
    expect(end.accounts).toMatchObject({ [cibId]: sum(false), [icbcId]: sum(true) })
  })
  test.each(Array.from({ length: 24 }, (_, i) => i + 1))('random transfers out of the books, %i', async seed => {
    let state = seed
    const pick = (n: number) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return Math.floor(((state ^ state >>> 13) >>> 0) / 2 ** 32 * n) }
    const date = (n: number) => `2026-01-${String(n).padStart(2, '0')}`
    const unique = seed % 2 === 0
    const sent = Array.from({ length: 7 }, (_, i) => ({ on: 3 + i * 3 + pick(3), cents: unique ? 10_000 + i : [10_000, 20_000][pick(2)], to: ['wallet', 'card', 'nowhere'][pick(3)], late: pick(3) }))
    const to = (name: string) => sent.filter(item => item.to === name)
    const files = [cibFile('CNY', ['2026-01-02', '示例店', -100], ...sent.map((item): Booked => item.to === 'card' ? [date(item.on), '信用卡还款', -item.cents, '信用卡还款'] : [date(item.on + (item.to === 'wallet' ? item.late : 0)), '测试甲', -item.cents, '转账汇款'])),
      wechat({ date: '2026-01-02 10:00:00', label: '示例店二', amount: '1.00', method: '零钱' }, ...to('wallet').map(item => ({ date: `${date(item.on)} 10:00:00`, kind: '零钱充值', label: '/', detail: '/', direction: '/', status: '充值完成', amount: yuan(item.cents), method: cibCard }))),
      citic(['2026-01-02', '示例店', -100], ...to('card').map((item): Booked => [date(item.on + item.late), '还款', item.cents]))]
    const list = files.map(file => ({ file, rank: pick(1000) })).sort((a, b) => a.rank - b.rank).map(item => item.file)
    const self = await books()
    const apart = new Set<string>()
    const check = async () => {
      const all = await self.db.transaction.findMany({ include: { sourceRecord: true }, where: { kind: 'transfer' } })
      // A row that was joined with its other side is explained.
      const explained = new Set(all.map(row => row.mergedIntoId))
      const rows = all.filter(row => !row.mergedIntoId && !explained.has(row.id))
      const outside = new Set((await chosen(self)).filter(item => item.field === 'counterpart').map(item => item.eventId))
      const at = (row: typeof rows[number]) => Date.parse(row.effectiveAt.slice(0, 10)) / 86_400_000
      const isCib = (row: typeof rows[number]) => row.sourceRecord!.source.startsWith('cib')
      const open = (await asked(self)).map(item => item.transactions.map(row => row.id))
      for (const bank of rows.filter(isCib)) for (const other of rows) {
        const gap = at(bank) - at(other)
        const fits = !isCib(other) && other.amountCents === bank.amountCents && (other.sourceRecord!.source === 'wechat' ? bank.description.includes('转账') && gap >= 0 && gap <= 3 : bank.description.includes('还款') && gap === 0)
        if (!fits || !outside.has(bank.id) && !outside.has(other.id) || apart.has(`${bank.id} ${other.id}`)) continue
        // Neither counts beside the answer without a question about one of the two.
        expect(open.flat().some(id => id === bank.id || id === other.id)).toBe(true)
      }
      return asked(self)
    }
    for (const file of [...list, ...list]) {
      await self.add(file)
      await check()
      for (let item; (item = (await self.inbox.list()).find(item => item.actions.some(other => other.id === 'outside_account')));) {
        await self.inbox.act(item.id, { action: 'outside_account' })
        await check()
      }
      for (let item; (item = (await check())[0]);) {
        const same = unique || pick(2) === 0
        const [row, other] = item.transactions
        await self.inbox.act(item.id, { action: same ? 'not_charged' : 'captured' })
        if (!same) for (const { id } of await self.db.transaction.findMany({ where: { amountCents: row.amountCents } })) for (const one of [row, other]) { apart.add(`${one.id} ${id}`); apart.add(`${id} ${one.id}`) }
      }
    }
    const end = await self.result()
    await self.add(...files)
    expect(await self.result()).toEqual(end)
    expect([end.spent, end.income]).toEqual([300, 0])
    if (!unique) return
    const sum = (rows: typeof sent) => rows.reduce((total, item) => total + item.cents, 0)
    expect(end.accounts).toMatchObject({ [cibId]: -100 - sum(sent), 'wechat-balance': sum(to('wallet')) - 100, [citicId]: sum(to('card')) - 100 })
  })
})
