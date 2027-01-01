import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { AccountsService } from '../modules/accounts/accounts.module'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { amount, MetricsService, monthEnd, shanghaiToday } from '../modules/metrics/metrics.service'
import { monthFact } from '../modules/advice/facts'
import { shiftDay } from '../modules/investments/dates'
import { ledgerTools, type LedgerServices } from '../modules/mcp/tools'
import { csv } from './fixtures.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { cgbPdf, type CgbRow } from './parsers/cgb-debit.test-helper'
import { cardRow, mail, section } from './parsers/cmb-credit.test-helper'
import { debitPdf, holder, type DebitRow } from './parsers/cmb-debit.test-helper'
import { prepareLedger } from './startup'

jest.setTimeout(60_000)

type File = [string, Buffer]
const cmbId = 'bank:招商银行:5500'
const cgbId = 'bank:广发银行:7788'
const deposit = 'deposit:招商银行'
const year = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`)
const cmbRow = (date: string, cents: number, summary: string, party: DebitRow['party'] = holder): DebitRow => ({ date, cents, summary, party })
const cmb = (rows: DebitRow[], name = 'cmb.pdf', opening = 90_000_000): File => [name, debitPdf(rows, { opening })]
const cgb = (rows: [string, number, string, string?][]): File => ['cgb.pdf', cgbPdf(rows.map(([date, cents, summary, account = '']): CgbRow =>
  ({ time: date + ' 08:15:30', cents, summary, party: account && holder, account })), { period: [rows[0][0], rows.at(-1)![0]] })]
const bill = (posted: string, cents: string, title: string): File =>
  [title + '.eml', mail(section([cardRow({ date: posted, posted, name: '自动还款', amount: cents })]), title)]

let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-worth-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(...files: File[]) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const intake = createIntake(db, data)
  const { parseInWorker: parse } = jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }
  const imports = new Imports(db, data, parse, intake.pipeline)
  const inbox = new MatchingContributor(db, intake.matching, intake.pipeline, intake.categories)
  const metrics = new MetricsService(db, { investments: {
    async valueAt() { return amount(0) }, async heldAt() { return new Map() }, async returnBetween() { return amount(0) }, async adjustmentsBetween() { return amount(0) },
    async linkedTransactionIds() { return [] }, async clearing() { return [] },
  } })
  const accounts = new AccountsService(db, metrics)
  const upload = async (...list: File[]) => {
    for (const [name, bytes] of list) expect(await imports.upload(name, bytes)).toMatchObject({ status: 'completed', error: null })
  }
  await upload(...files)
  const day = async (date: string) => {
    const state = await metrics.read()
    const groups = await state.groups(date)
    return { worth: await state.netWorth(date), groups, sum: groups.reduce((sum, group) => sum + (group.total.cents ?? 0), 0) }
  }
  return {
    db, intake, inbox, upload, accounts, metrics, day,
    enter: (id: string, date: string, balanceCents: number) => accounts.snapshot(id, { date, balanceCents }),
    prepare: async () => {
      await db.startupTask.upsert({ where: { name: 'rematch' }, create: { name: 'rematch' }, update: {} })
      await prepareLedger(db, intake)
    },
    worth: async (date: string) => (await day(date)).worth.total.cents,
    balance: async (id: string, date: string) => {
      const state = await metrics.read()
      return (await state.accountSummary(state.accounts.find(account => account.id === id)!, date)).balance.cents
    },
    questions: async () => (await inbox.list()).filter(item => item.transactions[0]?.kind === 'transfer'),
    legs: async (cents: number) => (await db.transaction.findMany({ where: { mergedIntoId: null, amountCents: BigInt(cents) }, include: { postings: { orderBy: [{ accountId: 'asc' }, { amountCents: 'asc' }] } } }))
      .map(row => [row.reason, ...row.postings.map(leg => [leg.accountId, Number(leg.amountCents)])]),
    /** The balances shown and the young transfers are net worth, and every change of it has a name. */
    check: async (young: (date: string) => number = () => 0) => {
      for (const month of year) {
        const date = monthEnd(month)
        const { worth, sum } = await day(date)
        expect([month, worth.total.cents]).toEqual([month, sum + young(date) + worth.unfilled])
        const page = (await metrics.accounts(month)).netWorth
        expect([month, page.onTheWayCents, page.accountsCents]).toEqual([month, young(date), sum])
        const { netWorth: { change, bridge } } = await metrics.overview('month', month)
        expect([month, change.cents]).toEqual([month, bridge.income.cents! - bridge.expense.cents! + bridge.investmentReturn.cents!
          + bridge.adjustments.cents! + bridge.unrecorded.cents!])
        expect([month, bridge.unexplained.cents]).toEqual([month, 0])
      }
    },
  }
}
type Ledger = Awaited<ReturnType<typeof ledger>>
const permutations = <T>(items: T[]): T[][] => items.length < 2 ? [items]
  : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))
const act = async (it: Ledger, date: string, action: string, value?: string) =>
  it.inbox.act((await it.questions()).find(item => item.title.startsWith(date))!.id, { action, value })

const fullYear = [
  ...year.flatMap(month => [
    cmbRow(month + '-05', 900_000, '代发工资', '示例科技有限公司'), cmbRow(month + '-08', -30_000, '快捷支付', '示例超市有限公司'),
  ]),
  cmbRow('2025-02-10', -1_000_000, '转账汇款'), cmbRow('2025-03-20', 5_000_000, '大额存单还本'),
  cmbRow('2025-04-28', 70_000, '汇入汇款'), cmbRow('2025-04-30', -200_000, '转账汇款'), cmbRow('2025-05-12', -2_000_000, '大额存单购买'),
  cmbRow('2025-06-27', -110_000, '一网通支付', '示例基金销售有限公司'), cmbRow('2025-08-21', -12_000, '信用卡自动还款'),
  cmbRow('2025-09-15', 2_000_000, '大额存单还本'), cmbRow('2025-11-28', -600_000, '转账汇款'),
].sort((a, b) => a.date.localeCompare(b.date))
const wallet: File = ['alipay.csv', csv(year.map((month, i) => [month + '-11 12:00:00', '餐饮美食', '合成商户', '', '合成午餐', '支出', '12.00', '余额', '交易成功', 'a' + i, '', '']), { alipay: true })]
const young = (date: string) => date === '2025-04-30' ? 200_000 - 70_000 : date === '2025-06-30' ? 110_000 : date === '2025-11-30' ? 600_000 : 0

it('is the sum of the accounts and of young transfers in every month, before and after each entry', async () => {
  const it = await ledger(cmb(fullYear), wallet)
  await it.db.account.create({ data: { id: 'card', name: '招商银行信用卡', kind: 'liability', institution: '招商银行' } })
  await it.db.account.create({ data: { id: 'savings', name: '他行卡', kind: 'bank' } })
  await it.db.account.create({ data: { id: 'manual', name: '手动账户', kind: 'bank', mode: 'manual' } })
  // The repayment finds the card with the next import.
  await it.upload(['more.csv', csv([['2025-12-20 12:00:00', '餐饮美食', '合成商户', '', '合成晚餐', '支出', '8.00', '余额', '交易成功', 'b1', '', '']], { alipay: true })])
  await it.check(young)
  const { bridge } = (await it.metrics.overview('month', '2025-12')).netWorth
  // The transfer of the end of November leaves in December.
  expect(bridge.unrecorded.cents).toBe(-600_000)

  const steps: [string, string, number][] = [
    [(await it.db.account.findFirstOrThrow({ where: { kind: 'wallet' } })).id, '2025-12-31', 50_000], ['card', '2025-12-31', -80_000], ['savings', '2025-12-31', 1_000_000], ['manual', '2025-01-31', 40_000], [deposit, '2025-12-31', 0],
  ]
  for (const [id, date, cents] of steps) {
    await it.enter(id, date, cents)
    await it.check(young)
  }
  // Every answer keeps today and the entered balance.
  const today = await it.worth('2025-12-31')
  await act(it, '2025-02-10', 'funding_account', 'savings')
  await it.check(young)
  await act(it, '2025-11-28', 'funding_account', 'savings')
  await it.check(date => date === '2025-11-30' ? 0 : young(date))
  await act(it, '2025-04-28', 'funding_account', 'manual')
  await act(it, '2025-04-30', 'outside_account')
  await it.check(date => date === '2025-06-30' ? 110_000 : 0)
  expect(await it.worth('2025-12-31')).toBe(today)
  expect(await it.balance('savings', '2025-12-31')).toBe(1_000_000)
  expect(await it.balance('savings', '2025-01-31')).toBe(0 - 600_000)
  expect(await it.questions()).toEqual([])
})

it('keeps an unknown transfer for five days, a closed one not at all, and never as income or spending', async () => {
  const it = await ledger(cmb([cmbRow('2025-03-10', -40_000, '转账汇款'), cmbRow('2025-03-30', 100, '账户结息', '批量结息')]))
  const before = await it.worth('2025-03-09')
  for (let age = 0; age < 8; age++) expect([age, await it.worth(shiftDay('2025-03-10', age))]).toEqual([age, before! - (age < 5 ? 0 : 40_000)])
  expect((await it.metrics.overview('month', '2025-03')).netWorth.bridge).toMatchObject({
    income: { cents: 100 }, expense: { cents: 0 }, investmentReturn: { cents: 0 }, unrecorded: { cents: -40_000 }, unexplained: { cents: 0 } })
  await act(it, '2025-03-10', 'outside_account')
  expect(await it.worth('2025-03-10')).toBe(before! - 40_000)
  expect(await it.questions()).toEqual([])
  expect(await it.legs(40_000)).toEqual([['outside_account', [cmbId, -40_000], ['in-transit', 40_000]]])
})

it('reads the month that has not ended as of today', async () => {
  const today = shanghaiToday()
  const it = await ledger(cmb([cmbRow(shiftDay(today, -1), -40_000, '转账汇款'), cmbRow(today, 100, '账户结息', '批量结息')]))
  const page = (await it.metrics.accounts(today.slice(0, 7))).netWorth
  expect([page.onTheWayCents, page.value.cents]).toEqual([40_000, page.accountsCents! + 40_000])
})

describe('a repayment', () => {
  const paid = cmb([cmbRow('2025-03-12', -10_000, '信用卡自动还款'), cmbRow('2025-03-20', 100, '账户结息', '批量结息')])
  const bills = { old: bill('0212', '¥-50.00', '2025年2月信用卡账单'), next: bill('0313', '¥-100.00', '2025年3月信用卡账单') }

  it('belongs to the only credit card, and the bill pairs with it in every order', async () => {
    for (const order of permutations([paid, bills.old, bills.next])) {
      const it = await ledger()
      for (const file of order) {
        await it.upload(file)
        const cards = await it.db.account.findMany({ where: { kind: 'liability' } })
        if (cards.length && await it.db.account.findUnique({ where: { id: cmbId } })) {
          // The bill of February was paid before the statement of the bank card starts.
          expect((await it.questions()).every(item => item.transactions.every(row => row.channel === 'cmb_credit'))).toBe(true)
          expect((await it.legs(10_000)).every(([reason]) => reason === null)).toBe(true)
        }
      }
      const card = await it.db.account.findFirstOrThrow({ where: { kind: 'liability' } })
      const legs = await it.db.posting.findMany({ where: { accountId: card.id, transaction: { mergedIntoId: null } } })
      expect(legs.reduce((sum, leg) => sum + leg.amountCents, 0n)).toBe(15_000n)
      expect(await it.db.transaction.count({ where: { mergedIntoId: { not: null } } })).toBe(1)
    }
  })

  it('does not count again when the debt is entered, and stays a question with two cards', async () => {
    const it = await ledger(bills.old, paid)
    const card = await it.db.account.findFirstOrThrow({ where: { kind: 'liability' } })
    await it.enter(card.id, '2025-04-30', -70_000)
    expect(await it.worth('2025-04-30')).toBe((await it.balance(cmbId, '2025-04-30'))! - 70_000)
    expect(await it.balance(card.id, '2025-03-11')).toBe(-80_000)
    await it.db.account.create({ data: { id: 'second', name: '招商银行第二张卡', kind: 'liability', institution: '招商银行' } })
    await it.prepare()
    expect((await it.questions()).map(item => item.title)).toContain('2025-03-12 · 招商银行 5500 · 转出 ¥100.00')
  })
})

describe('a deposit', () => {
  const ends = { opening: 90_000_000 }
  it('held what it pays back without a purchase, so net worth does not jump and it never goes below zero', async () => {
    const it = await ledger(cmb([
      cmbRow('2025-03-20', 5_000_000, '大额存单还本'), cmbRow('2025-03-20', 9_000, '大额存单付息'), cmbRow('2025-05-12', -2_000_000, '定期存款', ''),
      cmbRow('2025-07-12', 1_500_000, '定期支取'), cmbRow('2025-08-01', 1, '账户结息', '批量结息'),
    ], 'cmb.pdf', ends.opening))
    const all = await Promise.all(['2025-01-31', '2025-03-19', '2025-03-20', '2025-05-12', '2025-08-01'].map(date => it.balance(deposit, date)))
    expect(all).toEqual([5_000_000, 5_000_000, 0, 2_000_000, 500_000])
    expect(await it.worth('2025-03-19')).toBe(ends.opening + 5_000_000)
    expect(await it.worth('2025-03-20')).toBe(ends.opening + 5_000_000 + 9_000)
    expect(await it.db.account.findUnique({ where: { id: deposit } })).toMatchObject({ name: '招商银行 大额存单' })
    expect((await it.metrics.overview('month', '2025-03')).income.value.cents).toBe(9_000)
    expect(await it.questions()).toEqual([])
    await it.check()
    // An entered balance that the rows cannot reach shows as an adjustment of its month.
    await it.enter(deposit, '2025-08-31', 0)
    expect(await it.balance(deposit, '2025-04-30')).toBe(0)
    expect((await it.metrics.overview('month', '2025-08')).netWorth.bridge.adjustments.cents).toBe(-500_000)
    await it.check()
  })
})

describe('printed digits', () => {
  const out = (account: string) => cgb([['2025-03-05', -40_000, '转账支出', account], ['2025-03-25', 5, '结息转入']])
  const savings = { id: 'savings', name: '他行卡', kind: 'bank', last4: '4321' }

  it('give the transfer to the one account that has them, in every order and beside an entered balance', async () => {
    const it = await ledger()
    await it.db.account.create({ data: savings })
    await it.enter('savings', '2025-04-30', 300_000)
    await it.upload(out('6214000012344321'))
    expect(await it.legs(40_000)).toEqual([[null, [cgbId, -40_000], ['savings', 40_000]]])
    expect(await it.balance('savings', '2025-04-30')).toBe(300_000)
    expect(await it.balance('savings', '2025-03-04')).toBe(260_000)
    expect(await it.worth('2025-04-30')).toBe(300_000 + (await it.balance(cgbId, '2025-04-30'))!)
    await it.check()
    expect(JSON.stringify(await it.db.observation.findMany())).not.toContain('62140000')

    const later = await ledger(out('6214000012344321'))
    expect((await later.questions())[0].title).toBe('2025-03-05 · 广发银行 7788 · 转出 ¥400.00 · 对方尾号 4321')
    await later.db.account.create({ data: savings })
    await later.prepare()
    expect(await later.questions()).toEqual([])
  })

  it('stay a question for two accounts, for none, and for a card whose own rows explain its balances', async () => {
    const it = await ledger()
    await it.db.account.createMany({ data: [savings, { ...savings, id: 'twin' }] })
    await it.upload(out('6214000012344321'))
    expect(await it.questions()).toHaveLength(1)
    const covered = await ledger(cmb([cmbRow('2025-03-01', 100, '账户结息', '批量结息'), cmbRow('2025-03-30', 100, '账户结息', '批量结息')]), out('6214000012345500'))
    expect(await covered.questions()).toHaveLength(1)
    expect(await covered.balance(cmbId, '2025-03-30')).toBe(90_000_200)
  })

  it('give way to the statement of the other card when it arrives', async () => {
    const files = [out('6214000012345500'), cmb([cmbRow('2025-03-01', 100, '账户结息', '批量结息')], 'early.pdf'), cmb([cmbRow('2025-03-06', 40_000, '汇入汇款')], 'late.pdf', 90_000_100)]
    for (const order of permutations(files)) {
      const it = await ledger(...order)
      expect(await it.legs(40_000)).toEqual([[null, [cgbId, -40_000], [cmbId, 40_000], ['in-transit', -40_000], ['in-transit', 40_000]]])
      expect(await it.balance(cmbId, '2025-03-31')).toBe(90_040_100)
      expect(await it.questions()).toEqual([])
    }
  })
})

it('upgrades stored rows once: deposits are found, and rows without digits stay a question', async () => {
  const files = [cmb([cmbRow('2025-03-20', 5_000_000, '大额存单还本'), cmbRow('2025-05-12', -2_000_000, '大额存单购买', '')]),
    cgb([['2025-03-05', -40_000, '转账支出', '6214000012344321'], ['2025-03-25', 5, '结息转入']])]
  const it = await ledger(...files)
  // The state the previous version left behind.
  await it.db.$executeRaw`UPDATE observations SET payload = json_remove(payload, '$.peer')`
  await it.db.$executeRaw`UPDATE postings SET id = substr(id, 9), accountId = 'in-transit' WHERE id LIKE 'derived:%'`
  await it.db.transaction.updateMany({ where: { kind: 'transfer' }, data: { reason: 'unknown_transfer_counterpart' } })
  await it.db.transaction.updateMany({ where: { amountCents: 2_000_000n }, data: { kind: 'expense', reason: null } })
  await it.db.posting.deleteMany({ where: { accountId: 'in-transit', transaction: { amountCents: 2_000_000n } } })
  await it.db.account.delete({ where: { id: deposit } })
  await it.db.account.create({ data: { id: 'savings', name: '他行卡', kind: 'bank', last4: '4321' } })
  await it.prepare()
  expect(await it.legs(2_000_000)).toEqual([[null, [cmbId, -2_000_000], [deposit, 2_000_000]]])
  expect(await it.balance(deposit, '2025-01-31')).toBe(5_000_000)
  expect((await it.questions()).map(item => item.title)).toEqual(['2025-03-05 · 广发银行 7788 · 转出 ¥400.00'])
  const settled = await it.db.posting.findMany({ orderBy: { id: 'asc' } })
  await prepareLedger(it.db, it.intake)
  expect(await it.db.posting.findMany({ orderBy: { id: 'asc' } })).toEqual(settled)
  // The same statement uploaded again adds the digits and conflicts with nothing.
  await it.upload(['again.pdf', cgbPdf([{ time: '2025-03-05 08:15:30', cents: -40_000, summary: '转账支出', party: holder, account: '6214000012344321' },
    { time: '2025-03-25 08:15:30', cents: 5, summary: '结息转入', party: '', account: '' }], { period: ['2025-03-01', '2025-03-31'] })])
  expect(await it.legs(40_000)).toEqual([[null, [cgbId, -40_000], ['savings', 40_000]]])
})

it('refuses to call a row of a statement not charged, and the last answer counts', async () => {
  const it = await ledger(cmb([cmbRow('2025-03-10', -40_000, '转账汇款'), cmbRow('2025-03-10', -40_000, '转账汇款')]))
  await it.db.account.create({ data: { id: 'savings', name: '他行卡', kind: 'bank' } })
  const items = await it.questions()
  expect(items.map(item => item.actions.map(action => [action.id, action.label]))).toEqual(Array(2).fill([
    ['funding_account', '选择账本里的账户'], ['outside_account', '不在账本里的账户']]))
  await expect(it.inbox.act(items[0].id, { action: 'not_charged' })).rejects.toThrow()
  await it.inbox.act(items[0].id, { action: 'outside_account' })
  await it.inbox.act((await it.questions())[0].id, { action: 'funding_account', value: 'savings' })
  expect(await it.questions()).toEqual([])
  expect((await it.legs(40_000)).map(([reason]) => reason).sort()).toEqual([null, 'outside_account'].sort())
  await it.prepare()
  expect((await it.legs(40_000)).map(([reason]) => reason).sort()).toEqual([null, 'outside_account'].sort())
})

describe('a transfer to an account that is not in the books', () => {
  const sent = cgb([['2025-03-10', -40_000, '转账支出', '6214000012345500']])
  const received = cmb([cmbRow('2025-03-11', 40_000, '汇入汇款')])
  const both = [['account_contradicted', [cgbId, -40_000], ['in-transit', 40_000]], ['unknown_transfer_counterpart', [cmbId, 40_000], ['in-transit', -40_000]]]
  it.each(['captured', 'not_charged'])('the other card of the owner has it later: %s', async action => {
    const it = await ledger(sent)
    await act(it, '2025-03-10', 'outside_account')
    await it.upload(received)
    for (const again of [sent, received]) {
      expect((await it.legs(40_000)).sort()).toEqual(both)
      const items = await it.questions()
      expect(items.map(item => [item.detail, item.actions.map(action => action.id)])).toEqual([[expect.stringMatching(/^你回答过，这笔钱的另一边是「不在账本里的账户」。但/), ['captured', 'not_charged']]])
      await it.upload(again).catch(() => undefined)
    }
    await act(it, (await it.questions())[0].title.slice(0, 10), action)
    for (let i = 0; i < 2; i++) {
      const legs = await it.legs(40_000)
      if (action === 'captured') {
        expect(legs.map(([reason]) => reason).sort()).toEqual(['outside_account', 'unknown_transfer_counterpart'])
        expect((await it.questions()).map(item => item.title.slice(0, 10))).toEqual(['2025-03-11'])
      } else {
        // One day on the way.
        expect(legs).toEqual([[null, [cgbId, -40_000], [cmbId, 40_000], ['in-transit', -40_000], ['in-transit', 40_000]]])
        expect(await it.questions()).toEqual([])
      }
      await it.prepare()
    }
  })

  it('both cards were answered before the numbers told that they are one transfer: one question', async () => {
    const it = await ledger(sent)
    await act(it, '2025-03-10', 'outside_account')
    await it.upload(received)
    await act(it, (await it.questions())[0].title.slice(0, 10), 'captured')
    await act(it, '2025-03-11', 'outside_account')
    expect(await it.questions()).toEqual([])
    expect((await it.legs(40_000)).map(([reason]) => reason)).toEqual(['outside_account', 'outside_account'])
  })
})

describe('a repayment of loan principal', () => {
  const party = '示例银行客户零售贷款专户'
  const months = ['2025-02', '2025-03', '2025-04']
  const statement = () => cmb([...months.flatMap(month => [
    cmbRow(month + '-05', 900_000, '代发工资', '示例科技有限公司'), cmbRow(month + '-20', -500_000, '贷款还款', party),
  ]), cmbRow('2025-03-12', -30_000_000, '贷款还款', party), cmbRow('2025-03-14', -8_000, '快捷支付', '示例超市有限公司')]
    .sort((a, b) => a.date.localeCompare(b.date)), 'loan.pdf')

  async function books() {
    const it = await ledger(statement())
    const loan = (await it.accounts.write({ name: '示例房贷', group: 'credit', mode: 'manual', currency: 'CNY' })).id
    for (const [date, cents] of [['2025-01-31', -80_000_000], ['2025-02-28', -79_700_000], ['2025-03-31', -49_400_000], ['2025-04-30', -49_100_000]] as const) await it.enter(loan, date, cents)
    const row = await it.db.transaction.findFirstOrThrow({ where: { amountCents: 30_000_000n } })
    const choose = (categoryId: string | null, id = row.id) => it.intake.categories.patch(id, { categoryId })
    const state = async () => ({
      worth: await Promise.all(year.map(month => it.worth(monthEnd(month)))),
      balances: await Promise.all(year.map(month => it.balance(cmbId, monthEnd(month)))), loan: await it.balance(loan, '2025-03-31'),
      transit: (await it.metrics.accounts('2025-03')).netWorth.onTheWayCents,
    })
    const march = async () => {
      const { expense, savings, pace, netWorth: { bridge } } = await it.metrics.overview('month', '2025-03')
      const summary = (await it.metrics.read()).categorySummary('2025-03', 'expense')
      return { expense: expense.value.cents, count: expense.count, daily: expense.dailyAverageCents, rate: savings.rate, highlight: pace.highlight?.cents,
        housing: summary.categories.find(item => item.id === 'housing')!.cents, unclassified: summary.uncategorized.count,
        adjustments: bridge.adjustments.cents, unrecorded: bridge.unrecorded.cents, unexplained: bridge.unexplained.cents }
    }
    return { ...it, row, choose, state, march }
  }

  it('leaves every figure of spending, while balances, net worth and its explanation stay whole', async () => {
    const it = await books()
    const [state, march] = [await it.state(), await it.march()]
    expect(march).toMatchObject({ expense: 30_508_000, count: 3, housing: 30_500_000, highlight: 30_000_000, adjustments: 30_300_000, unrecorded: 0, unexplained: 0 })
    await it.check()

    expect(await it.choose('transfer-3')).toMatchObject({ kind: 'transfer', categoryId: 'transfer-3', categoryName: '还贷款本金', parentCategoryName: '账户互转', categorySource: 'user', amountCents: 30_000_000 })
    expect(await it.march()).toEqual({ expense: 508_000, count: 2, daily: Math.round(508_000 / 31), rate: (900_000 - 508_000) / 900_000, highlight: 500_000,
      housing: 500_000, unclassified: 0, adjustments: 30_300_000, unrecorded: -30_000_000, unexplained: 0 })
    expect(await it.state()).toEqual(state)
    await it.check()
    // The stored row and its money are untouched, so nothing is on its way and the choice can be taken back.
    expect(await it.legs(30_000_000)).toEqual([[null, [cmbId, -30_000_000]]])
    expect(await it.intake.categories.transactions({ category: 'transfer-3' })).toMatchObject({ total: 1, entries: [{ id: it.row.id }] })

    expect(await it.choose('housing-1')).toMatchObject({ kind: 'expense', categoryId: 'housing-1' })
    expect(await it.march()).toEqual(march)
    expect(await it.state()).toEqual(state)
    await it.check()
  })

  it('is explained without a loan account too, and does not touch a paying account kept by hand', async () => {
    const it = await ledger(statement())
    const row = await it.db.transaction.findFirstOrThrow({ where: { amountCents: 30_000_000n } })
    await it.intake.categories.patch(row.id, { categoryId: 'transfer-3' })
    await it.check()
    await it.db.account.update({ where: { id: cmbId }, data: { mode: 'manual' } })
    expect((await it.metrics.read()).unrecorded({ from: '2025-03-01', to: '2025-03-31' }).cents).toBe(0)
  })

  it('is a choice for one row: other payments, rules and later rows of the same bank stay spending', async () => {
    const it = await books()
    const rules = await it.db.categoryRule.count()
    await it.choose('transfer-3')
    const april = cmb([cmbRow('2025-05-20', -500_000, '贷款还款', party), cmbRow('2025-05-21', 700, '退款', party)], 'may.pdf', 90_000_000)
    await it.upload(april)
    const { entries } = await it.intake.categories.transactions({ category: 'housing-1' })
    expect(entries.map(entry => [entry.effectiveAt.slice(0, 7), entry.kind])).toEqual([['2025-05', 'expense'], ['2025-04', 'expense'], ['2025-03', 'expense'], ['2025-02', 'expense']])
    expect((await it.intake.categories.transactions({ category: 'transfer-3' })).total).toBe(1)
    expect(await it.db.categoryRule.count()).toBe(rules)

    const rule = { field: 'counterparty', op: 'equals', value: party, categoryId: 'transfer-3' } as const
    await expect(it.intake.categories.patch(it.row.id, { categoryId: 'transfer-3', saveAsRule: rule })).rejects.toThrow('category')
    await expect(it.intake.categories.rule(rule, '2025-03')).rejects.toThrow('rule')
    const income = await it.db.transaction.findFirstOrThrow({ where: { kind: 'income' } })
    await expect(it.choose('transfer-3', income.id)).rejects.toThrow('category')
    await expect(it.choose('transfer', it.row.id)).rejects.toThrow('category')
  })

  it('survives another import of the statement and a new match of all rows', async () => {
    const it = await books()
    await it.choose('transfer-3')
    const [state, march] = [await it.state(), await it.march()]
    const [name, bytes] = statement()
    await it.upload(['again-' + name, bytes])
    await it.prepare()
    expect(await it.state()).toEqual(state)
    expect(await it.march()).toEqual(march)
    expect((await it.intake.categories.byIds([it.row.id]))[0]).toMatchObject({ kind: 'transfer', categoryId: 'transfer-3' })
    await it.check()
  })

  it('is no spending for the assistant and no regular charge or large payment in the findings', async () => {
    const it = await books()
    const tools = ledgerTools({ db: it.db, metrics: it.metrics, categories: it.intake.categories } as LedgerServices)
    const ask = async (name: string, input: Record<string, unknown>) => JSON.parse((await tools.find(tool => tool.name === name)!.answer(input)).text)
    const paid = async () => (await ask('get_spending', { month: '2025-03', months: 1, kind: 'spending' })).months[0]
    expect(await paid()).toMatchObject({ total: '305080.00', rows: 3 })
    await it.choose('transfer-3')
    const after = await paid()
    expect(after).toMatchObject({ total: '5080.00', rows: 2 })
    expect(after.largest_payments.map((row: { amount: string }) => row.amount)).toEqual(['5000.00', '80.00'])
    const listed = await ask('list_transactions', { category: '还贷款本金', page: 1, page_size: 10 })
    expect(listed.transactions).toMatchObject([{ type: 'transfer', amount: '300000.00', category: '还贷款本金', counts_in_totals: false }])
    const fact = monthFact(await it.metrics.read(), '2025-03')
    expect(JSON.stringify(fact, (_, value) => typeof value === 'bigint' ? Number(value) : value)).not.toContain('30000000')
  })
})
