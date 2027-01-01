import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { MatchingContributor } from '../../modules/inbox/matching-contributor'
import { expectSameBooks } from '../../modules/journal/compare.test-helper'
import { MetricsService } from '../../modules/metrics/metrics.service'
import { digest } from '../archive'
import { Imports } from '../imports'
import { createIntake } from '../intake'
import type { Provider, Row } from './contract'
import { read } from './engine'
import { tableProvider } from './table'
import { day, money } from './values'

jest.setTimeout(60_000)

type Payment = { day: string; cents: number; party?: string; posted?: string; account?: string; role?: string; balance?: number; currency?: 'USD' }
/** card: what the owner answered for the rows that print none. */
type File = { format: 'a' | 'b'; rows: Payment[]; period?: [string, string]; exported?: string; card?: string }

const format = (id: string, product: 'debit' | 'credit', { balance = false, posted = true, prefix = '', shared = false } = {}): Provider => tableProvider({
  id, code: product === 'debit' ? 'icbc' : 'citic', bank: product === 'debit' ? '工商银行' : '中信银行', product, proves: balance ? ['balance'] : [],
  columns: ['日期', '入账', '金额', '户名', '卡号', '用途', '余额', '币种'],
  printed({ text }) {
    const [from, to, exportedAt] = text.split(' ')
    return from ? { period: { from, to }, ...(exportedAt && { exportedAt }) } : {}
  },
  row: (cell, _, line): Row => ({
    line, date: day(cell('日期')), ...(product === 'credit' && posted && { postedAt: day(cell('入账')) }), cents: money(cell('金额')), currency: cell('币种'), account: cell('卡号'),
    ...(balance && { balance: money(cell('余额')) }), text: { type: '', party: cell('户名') && prefix + cell('户名'), note: '' },
  }),
  // Two formats that print too little in common: each has identities of its own.
  identity: ({ text, balance }) => shared ? [balance] : [id, text.party, balance],
  role: ({ cents, text }) => /转账/.test(text.party) ? 'own-transfer' : /基金/.test(text.party) ? 'investment' : cents > 0 ? 'unknown' : 'purchase',
})
const debit = { a: format('icbc-debit-a', 'debit'), b: format('icbc-debit-b', 'debit', { prefix: '网上-' }) }
const printed = { a: format('icbc-debit-a', 'debit', { balance: true }), b: format('icbc-debit-b', 'debit', { balance: true }) }
const shared = { a: format('icbc-debit-a', 'debit', { balance: true, shared: true }), b: format('icbc-debit-b', 'debit', { balance: true, shared: true, prefix: '网上-' }) }
const credit = { a: format('citic-credit-a', 'credit'), b: format('citic-credit-b', 'credit') }
const unposted = { a: credit.a, b: format('citic-credit-b', 'credit', { posted: false }) }

const on = (n: number) => `2026-01-${String(n).padStart(2, '0')}`
const pay = (n: number, cents: number, party = '', more: Partial<Payment> = {}): Payment => ({ day: on(n), cents: -cents, party, ...more })

let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-overlap-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
afterEach(async () => {
  for (const db of open.splice(0)) {
    await expectSameBooks(db)
    await db.$disconnect()
  }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function books(formats: { a: Provider; b: Provider } = debit) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const { matching, categories, pipeline } = createIntake(db, data)
  const statement = ({ format, rows, period, exported, card }: File) => read(formats[format], { kind: 'table', rows: [
    [[...period ?? [], exported ?? ''].join(' ').trim()], ['日期', '入账', '金额', '户名', '卡号', '用途', '余额', '币种'],
    ...rows.map(row => [row.day, row.posted ?? row.day, (row.cents / 100).toFixed(2), row.party ?? '', row.account ?? '9876', '', ((row.balance ?? 0) / 100).toFixed(2), row.currency ?? 'CNY']),
  ] }, card)
  const imports = new Imports(db, data, async (name, bytes) => {
    return { files: (JSON.parse(bytes.toString()) as File[]).map((file, i) => ({ hash: `${name}${i}${bytes.toString()}`, statement: statement(file) })) }
  }, pipeline)
  let uploads = 0
  const upload = async (...files: File[]) => {
    const batch = await imports.upload(`${uploads++}.zip`, Buffer.from(JSON.stringify(files)))
    expect(batch).toMatchObject({ status: 'completed', error: null })
    return batch.coverage.map(item => item.overlap)
  }
  /** Books the days of an uploaded file from it. */
  const replace = async (file: File, change?: () => Promise<unknown>) => {
    const bytes = Buffer.from(JSON.stringify([file]))
    const batch = (await imports.list(1)).find(item => item.id === digest(bytes))!
    const { plan, ...shown } = await imports.replacement(batch.id, batch.coverage[0].hash)
    await change?.()
    const { coverage: [{ overlap }] } = await imports.replace(batch.id, batch.coverage[0].hash, plan)
    return { ...shown, overlap }
  }
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  return {
    db, upload, replace, inbox,
    cards: async () => (await db.posting.findMany({ where: { accountId: { startsWith: 'bank:' }, transaction: { state: 'posted' } } })).map(leg => `${leg.effectiveAt.slice(8, 10)} ${leg.accountId.slice(-4)} ${leg.amountCents}`).sort(),
    booked: async () => (await db.transaction.findMany({ where: { state: 'posted', mergedIntoId: null } })).map(item => `${item.effectiveAt.slice(8, 10)} ${item.amountCents}`).sort(),
    balance: async () => Number((await db.posting.aggregate({ where: { transaction: { state: 'posted' }, accountId: { startsWith: 'bank:' } }, _sum: { amountCents: true } }))._sum.amountCents ?? 0n),
    questions: async () => (await inbox.list()).filter(item => item.detail === 'possible_same_payment'),
  }
}

// Complete from the 1st to the 20th, and from the 10th to the 31st.
const early = (format: 'a' | 'b', ...rows: Payment[]): File => ({ format, rows, period: [on(1), on(20)], exported: on(21) })
const late = (format: 'a' | 'b', ...rows: Payment[]): File => ({ format, rows, period: [on(10), on(31)], exported: '2026-02-01' })
const month = [pay(2, 100, '示例书店'), pay(10, 200, '示例书店'), pay(15, 300), pay(15, 300), pay(20, 400, '示例饭店'), pay(21, 400, '示例饭店'), pay(30, 500)]
const between = (from: number, to: number) => month.filter(item => item.day >= on(from) && item.day <= on(to))
const all = month.map(item => `${item.day.slice(8)} ${-item.cents}`)

describe.each([['a', 'b'], ['b', 'a']] as const)('first %s, then %s', (one, two) => {
  test('a day that the first file covers completely is booked once', async () => {
    const { upload, booked, balance } = await books()
    expect(await upload(early(one, ...between(1, 20)))).toEqual([undefined])
    expect(await upload(late(two, ...between(10, 31)))).toEqual([{ rows: 4, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(all)
    expect(await balance()).toBe(-2200)
  })

  test('the later days first', async () => {
    const { upload, booked } = await books()
    await upload(late(one, ...between(10, 31)))
    expect(await upload(early(two, ...between(1, 20)))).toEqual([{ rows: 4, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(all)
  })

  test('both files in one upload', async () => {
    const { upload, booked } = await books()
    expect(await upload(early(one, ...between(1, 20)), late(two, ...between(10, 31)))).toEqual([undefined, { rows: 4, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(all)
  })

  test('says how many rows of a covered day are not in the books', async () => {
    const { upload, booked } = await books()
    await upload(early(one, pay(2, 100), pay(15, 300)))
    expect(await upload(late(two, pay(15, 300), pay(15, 300), pay(16, 700), pay(25, 900)))).toEqual([{ rows: 3, unmatched: 2, unclear: 0 }])
    expect(await booked()).toEqual(['02 100', '15 300', '25 900'])
  })

  test('on the last day of a file exported that day, only the rows without a partner are booked', async () => {
    const { upload, booked } = await books()
    await upload({ ...early(one, pay(2, 100), pay(20, 400, '示例饭店')), exported: on(20) })
    expect(await upload(late(two, pay(20, 400, '示例饭店'), pay(20, 400, '示例饭店'), pay(20, 800, '示例药店')))).toEqual([{ rows: 1, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(['02 100', '20 400', '20 400', '20 800'])
  })

  test('the same without a printed period, on the first and the last day', async () => {
    const { upload, booked } = await books()
    await upload({ format: one, rows: [pay(5, 100, '示例书店'), pay(7, 200), pay(9, 300, '示例饭店')] })
    expect(await upload({ format: two, rows: [pay(4, 50), pay(5, 100, '示例书店'), pay(5, 150), pay(7, 200), pay(9, 300, '示例饭店'), pay(9, 350), pay(10, 400)] }))
      .toEqual([{ rows: 3, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(['04 50', '05 100', '05 150', '07 200', '09 300', '09 350', '10 400'])
  })

  test('a row that could be the same one waits for the owner', async () => {
    for (const [action, rows, cents] of [['captured', ['02 100', '20 400', '20 400'], -900], ['not_charged', ['02 100', '20 400'], -500]] as const) {
      const { upload, booked, balance, questions, inbox, db } = await books()
      await upload({ ...early(one, pay(2, 100), pay(20, 400, '示例饭店')), exported: on(20) })
      const again = late(two, pay(20, 400, '示例药店'))
      expect(await upload(again)).toEqual([{ rows: 0, unmatched: 0, unclear: 1 }])
      expect(await booked()).toEqual(['02 100', '20 400'])
      expect(await balance()).toBe(-500)
      const metrics = await new MetricsService(db).read()
      const january = { from: on(1), to: on(31) }
      expect(metrics.reasons(january)).toContain('unresolved_rows')
      expect(metrics.totals(january).expense.cents).toBe(500)
      const [question, ...more] = await questions()
      expect(more).toEqual([])
      expect(question.actions.map(item => item.id)).toEqual(['captured', 'not_charged'])
      expect(question.transactions).toHaveLength(1)
      // The row stays a question when another file of the format has it, until there is an answer, and the answer stays.
      const longer = late(two, pay(20, 400, '示例药店'), pay(28, 50))
      await upload(longer)
      expect(await questions()).toHaveLength(1)
      await inbox.act((await questions())[0].id, { action, value: undefined } as never)
      expect(await questions()).toEqual([])
      expect(await booked()).toEqual([...rows, '28 50'])
      expect(await balance()).toBe(cents - 50)
      await upload(late(two, pay(20, 400, '示例药店'), pay(28, 50), pay(29, 60)))
      expect(await questions()).toEqual([])
      expect(await booked()).toEqual([...rows, '28 50', '29 60'])
    }
  })

  test('an unclear transfer is open again after the answer, like any other one', async () => {
    for (const [party, reason] of [['转账', 'unknown_transfer_counterpart'], ['示例基金', 'fund_in_transit']]) {
      const { upload, questions, inbox, db } = await books()
      await upload({ ...early(one, pay(2, 100), pay(20, 400, '示例饭店')), exported: on(20) })
      await upload(late(two, pay(20, 400, party)))
      const [question] = await questions()
      await inbox.act(question.id, { action: 'captured' } as never)
      const [row] = await db.transaction.findMany({ where: { kind: 'transfer' }, include: { postings: true } })
      expect(row).toMatchObject({ state: 'posted', reason })
      expect(row.postings.reduce((sum, leg) => sum + leg.amountCents, 0n)).toBe(0n)
    }
  })

  test('equal balances are the same row and different ones are not', async () => {
    const { upload, booked, questions } = await books(printed)
    await upload({ ...early(one, pay(19, 100, '甲店', { balance: 1000 }), pay(20, 400, '乙店', { balance: 600 })), exported: on(20) })
    expect(await upload(late(two, pay(20, 400, '丙店', { balance: 600 }), pay(20, 400, '乙店', { balance: 200 })))).toEqual([{ rows: 1, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(['19 100', '20 400', '20 400'])
    expect(await questions()).toEqual([])
  })

  test('an equal name does not help when the balances differ', async () => {
    const { upload, booked } = await books(printed)
    await upload({ ...early(one, pay(20, 400, '乙店', { balance: 600 })), exported: on(20) })
    expect(await upload(late(two, pay(20, 400, '乙店', { balance: 200 })))).toEqual([undefined])
    expect(await booked()).toEqual(['20 400', '20 400'])
  })

  test('rows of the own format are never taken for the other one', async () => {
    const { upload, booked } = await books()
    await upload({ ...early(one, pay(2, 100)), exported: on(20) })
    await upload(late(two, pay(20, 400, '示例饭店')))
    await upload(late(two, pay(20, 400, '示例饭店'), pay(20, 400, '示例饭店')))
    expect(await booked()).toEqual(['02 100', '20 400', '20 400'])
    await upload(late(two, pay(20, 400, '示例饭店分店')))
    expect(await booked()).toEqual(['02 100', '20 400', '20 400', '20 400'])
  })

  test('two formats with one identity are one row, whatever words they use', async () => {
    const { upload, db } = await books(shared)
    const rows = [pay(5, 100, '甲店', { balance: 1000 }), pay(6, 400, '乙店', { balance: 600 })]
    await upload(early(one, ...rows))
    expect(await upload(early(two, ...rows))).toEqual([undefined])
    expect(await db.observation.count()).toBe(4)
    expect(await db.transaction.findMany({ select: { state: true, reason: true } })).toEqual([{ state: 'posted', reason: null }, { state: 'posted', reason: null }])
  })

  test('another card is not covered', async () => {
    const { upload, booked } = await books()
    await upload(early(one, pay(15, 300)))
    expect(await upload(late(two, pay(15, 300, '', { account: '1111' })))).toEqual([undefined])
    expect(await booked()).toEqual(['15 300', '15 300'])
  })

  test('a third file of the first format adds only what is missing', async () => {
    const { upload, booked } = await books()
    await upload(early(one, ...between(1, 20)))
    await upload(late(two, ...between(10, 31)))
    await upload({ format: one, rows: month, period: [on(1), on(31)], exported: '2026-02-01' })
    expect(await booked()).toEqual(all)
  })

  test('a card bill counts by the day of the booking', async () => {
    const { upload, booked } = await books(credit)
    // Paid on the 20th, booked on the 21st: not in the first bill.
    await upload(early(one, pay(14, 100), pay(20, 200, '示例饭店')))
    expect(await upload(late(two, pay(20, 200, '示例饭店'), pay(20, 200, '示例饭店', { posted: on(21) })))).toEqual([{ rows: 1, unmatched: 0, unclear: 0 }])
    expect(await booked()).toEqual(['14 100', '20 200', '20 200'])
  })

  test('without the day of the booking, the days around the edge of a bill are not taken as complete', async () => {
    const { upload, booked } = await books(unposted)
    await upload({ format: one, rows: [pay(5, 90), pay(18, 200, '示例饭店')], period: [on(1), on(20)], exported: on(21) })
    await upload({ format: two, rows: [pay(10, 90), pay(18, 200, '示例饭店'), pay(19, 300, '示例药店')], period: [on(1), on(25)], exported: on(26) })
    // The 10th is complete in both. The 19th may be in the next bill of the first format, so it is booked.
    expect(await booked()).toEqual(['05 90', '18 200', '19 300'])
  })
})

test('one format alone never withholds its own rows', async () => {
  const { upload, booked } = await books()
  await upload(early('a', ...between(1, 20)))
  expect(await upload(late('a', ...between(10, 31)))).toEqual([undefined])
  expect(await booked()).toEqual(all)
})

// The bill of a main card and a supplementary card. One format prints the card of every row, the other none, so the owner has said one for all.
describe.each([['the bill that prints the cards', 'the file without cards'], ['the file without cards', 'the bill that prints the cards']])('first %s, then %s', first => {
  const main = '9876'
  const second = '5432'
  const order = (...files: [File, File]) => first === 'the bill that prints the cards' ? files : [...files].reverse()
  const both = (rows: Payment[]): [File, File] => [
    { format: 'a', rows, period: [on(1), on(31)], exported: '2026-02-01' },
    { format: 'b', rows: rows.map(row => ({ ...row, account: '' })), card: main },
  ]
  const import2 = async (it: Awaited<ReturnType<typeof books>>, [one, two]: File[]) => {
    expect(await it.upload(one)).toEqual([undefined])
    return (await it.upload(two))[0]
  }
  const rows = [pay(3, 100, '甲店'), pay(15, 300, '乙店', { account: second }), pay(20, 400, '丙店'), pay(28, 500, '丁店')]

  test.each([['not_charged', -1300], ['captured', -1600]] as const)('a payment of the supplementary card is asked, and %s counts it', async (action, balance) => {
    const it = await books(credit)
    const files = order(...both(rows))
    expect(await import2(it, files)).toMatchObject({ unmatched: 0, unclear: 1 })
    expect(await it.booked()).toEqual(['03 100', '15 300', '20 400', '28 500'])
    expect(await it.balance()).toBe(-1300)
    // Both files once more, in other bytes: still one question.
    for (const file of files) await it.upload({ ...file, rows: [...file.rows, pay(29, 50, '戊店', file.card ? { account: '' } : {})] })
    const [question, ...more] = await it.questions()
    expect(more).toEqual([])
    expect(question.transactions).toHaveLength(1)
    await it.inbox.act(question.id, { action } as never)
    for (const file of files) await it.upload({ ...file, rows: [...file.rows, pay(29, 50, '戊店', file.card ? { account: '' } : {}), pay(30, 60, '己店', file.card ? { account: '' } : {})] })
    expect(await it.questions()).toEqual([])
    expect(await it.balance()).toBe(balance - 110)
  })

  const right = ['03 9876 -100', '15 5432 -300', '20 9876 -400', '28 9876 -500']
  test.each([[undefined], ['captured'], ['not_charged']] as const)('the days from the bill that prints the cards, after the answer %s', async action => {
    const it = await books(credit)
    const files = order(...both(rows))
    await import2(it, files)
    if (action) await it.inbox.act((await it.questions())[0].id, { action } as never)
    const [bill, file] = both(rows)
    // The file that is in the books has nothing to replace.
    if (first === 'the bill that prints the cards') await it.replace(file)
    expect(await it.replace(bill)).toMatchObject({ added: 0, hidden: 0 })
    expect(await it.questions()).toEqual([])
    expect(await it.cards()).toEqual(right)
    expect(await it.db.sourceRecord.count()).toBe(4)
  })

  /** The answer on every question, and then the days from the bill. For the bill to have something to replace, the other file takes its place before. */
  const answered = async (payments: Payment[], act: (it: Awaited<ReturnType<typeof books>>) => Promise<unknown>) => {
    const it = await books(credit)
    const [bill, file] = both(payments)
    await import2(it, order(bill, file))
    await act(it)
    if (first === 'the bill that prints the cards') await it.replace(file)
    return { ...it, bill }
  }
  const sayAll = (action: string) => async ({ questions, inbox }: Awaited<ReturnType<typeof books>>) => {
    for (const question of await questions()) await inbox.act(question.id, { action } as never)
  }
  // The first and the last day of the file without cards can be incomplete, so they stay with the bill.
  const edges = first === 'the bill that prints the cards' ? 2 : 0
  const twice = [pay(3, 100, '甲店'), pay(15, 300, '乙店', { account: second }), pay(18, 700, '己店', { account: second }), pay(20, 400, '丙店'), pay(28, 500, '丁店')]

  test('every answer 是另一笔 that does not hold any more is shown before, with the card of the bill', async () => {
    const it = await answered(twice, sayAll('captured'))
    expect(await it.balance()).toBe(-3000)
    expect(await it.replace(it.bill)).toMatchObject({ kept: 5 - edges, added: 0, removed: [], hidden: 0, onceHidden: 0, once: [
      { date: on(15), name: '乙店', cents: 300, currency: 'CNY', card: second, lost: [] }, { date: on(18), name: '己店', cents: 700, currency: 'CNY', card: second, lost: [] },
    ] })
    expect([await it.balance(), await it.questions()]).toEqual([-2000, []])
  })

  test.each([[undefined], ['not_charged']])('without such an answer there is nothing to show, answer: %s', async action => {
    const it = await answered(twice, async it => { if (action) await sayAll(action)(it) })
    expect(await it.balance()).toBe(-2000)
    expect(await it.replace(it.bill)).toMatchObject({ kept: 5 - edges, added: 0, removed: [], once: [], onceHidden: 0 })
    expect(await it.balance()).toBe(-2000)
  })

  test('a hidden one is only counted, and a note is named', async () => {
    const it = await answered(twice, async it => {
      await sayAll('captured')(it)
      const said = (await it.db.ownerCorrection.findMany()).map(item => item.eventId)
      const [a, b] = await it.db.transaction.findMany({ where: { id: { in: said } }, orderBy: { effectiveAt: 'asc' } })
      await it.db.hiddenTransaction.create({ data: { transactionId: a.id, hiddenAt: new Date() } })
      await it.db.transactionAnnotation.create({ data: { transactionId: b.id, note: '示例备注', noteEditedAt: new Date() } })
    })
    expect(await it.replace(it.bill)).toMatchObject({ removed: [], hidden: 0, onceHidden: 1, once: [{ date: on(18), name: '己店', lost: ['备注'] }] })
    expect(await it.balance()).toBe(-2000)
  })

  test('an answer given after the preview is shown first', async () => {
    const it = await answered(twice, async () => undefined)
    const before = await it.cards()
    await expect(it.replace(it.bill, () => sayAll('captured')(it))).rejects.toThrow('账本刚刚有变化')
    expect(await it.cards()).not.toEqual(before)
    expect(await it.balance()).toBe(-3000)
  })

  test('equal payments of both cards: the bill has two, so only the third goes', async () => {
    const it = await answered([pay(3, 100, '甲店'), pay(15, 300, '乙店'), pay(15, 300, '乙店', { account: second }), pay(28, 500, '丁店')], sayAll('captured'))
    expect(await it.balance()).toBe(-1500)
    expect(await it.replace(it.bill)).toMatchObject({ kept: 4 - edges, removed: [], once: [{ date: on(15), cents: 300, card: second }] })
    expect(await it.cards()).toEqual(['03 9876 -100', '15 5432 -300', '15 9876 -300', '28 9876 -500'])
  })

  test.each([['captured', -1600], ['not_charged', -1300]] as const)('the days from the file without cards: still a question, and %s counts', async (action, balance) => {
    const it = await books(credit)
    const files = order(...both(rows))
    await import2(it, files)
    const [bill, file] = both(rows)
    if (first !== 'the bill that prints the cards') await it.replace(bill)
    expect(await it.replace(file)).toMatchObject({ removed: [], overlap: { unmatched: 0, unclear: 1 } })
    expect(await it.questions()).toHaveLength(1)
    expect(await it.balance()).toBe(-1300)
    await it.inbox.act((await it.questions())[0].id, { action } as never)
    expect(await it.balance()).toBe(balance)
  })

  // The bill knows the card of every payment, so after it there is nothing left to ask, see above.
  if (first === 'the bill that prints the cards') test.each([['not_charged', -1300], ['captured', -1600]] as const)('the question and the answer %s stay when the file without cards takes the place of the bill', async (action, balance) => {
    for (const when of ['before', 'after']) {
      const it = await books(credit)
      const files = order(...both(rows))
      await import2(it, files)
      const answer = async () => {
        const [question, ...more] = await it.questions()
        expect(more).toEqual([])
        await it.inbox.act(question.id, { action } as never)
      }
      if (when === 'before') await answer()
      expect(await it.replace(files[1])).toMatchObject({ added: 0, removed: [], hidden: 0 })
      if (when === 'after') {
        expect(await it.balance()).toBe(-1300)
        await answer()
      }
      expect([when, await it.balance(), await it.questions()]).toEqual([when, balance, []])
    }
  })

  test('equal payments of both cards on one day', async () => {
    const it = await books(credit)
    // The names are equal as well, as for two tickets.
    const files = order(...both([pay(3, 100, '甲店'), pay(15, 300, '乙店'), pay(15, 300, '乙店', { account: second }), pay(28, 500, '丁店')]))
    expect(await import2(it, files)).toMatchObject({ unmatched: 0, unclear: 1 })
    expect(await it.booked()).toEqual(['03 100', '15 300', '15 300', '28 500'])
    expect(await it.questions()).toHaveLength(1)
  })

  test('a payment that the bill has on the asked card is paired with it first', async () => {
    const it = await books(credit)
    const [bill] = both([pay(3, 100, '甲店'), pay(15, 300, '乙店', { account: second }), pay(15, 300, '乙店'), pay(28, 500, '丁店')])
    const [, file] = both([pay(3, 100, '甲店'), pay(15, 300, '乙店'), pay(28, 500, '丁店')])
    expect(await import2(it, order(bill, file))).toMatchObject({ unmatched: 0, unclear: 0 })
    expect(await it.booked()).toEqual(['03 100', '15 300', '15 300', '28 500'])
  })

  test('a bill that has payments of the supplementary card alone', async () => {
    const it = await books(credit)
    const files = order(...both([pay(3, 100, '甲店', { account: second }), pay(15, 300, '乙店', { account: second })]))
    expect(await import2(it, files)).toMatchObject({ rows: 0, unclear: 2 })
    expect(await it.booked()).toEqual(['03 100', '15 300'])
    expect(await it.questions()).toHaveLength(2)
  })

  test('on the first or last day of a file, the other card is asked as well', async () => {
    const it = await books(credit)
    const [bill, file] = both([pay(3, 100, '甲店'), pay(20, 400, '丙店', { account: second })])
    expect(await import2(it, order({ ...bill, period: undefined, exported: undefined }, file))).toMatchObject({ unmatched: 0, unclear: 1 })
    expect(await it.booked()).toEqual(['03 100', '20 400'])
  })

  test('another day, direction, amount or currency is no question', async () => {
    for (const other of [pay(16, 300), pay(15, -300), pay(15, 301), pay(15, 300, '', { currency: 'USD' })]) {
      const it = await books(credit)
      const [bill] = both([pay(3, 100, '甲店'), { ...other, account: second }, pay(28, 500, '丁店')])
      const [, file] = both([pay(3, 100, '甲店'), pay(15, 300), pay(28, 500, '丁店')])
      await import2(it, order(bill, file))
      expect(await it.questions()).toEqual([])
    }
  })

  test('a payment that only the bill has is booked, and one that only the file has on a day of the bill is named', async () => {
    const it = await books(credit)
    const [bill] = both([pay(3, 100, '甲店'), pay(15, 700, '乙店', { account: second }), pay(28, 500, '丁店')])
    const [, file] = both([pay(3, 100, '甲店'), pay(16, 900), pay(28, 500, '丁店')])
    const overlap = await import2(it, order(bill, file))
    const last = first === 'the bill that prints the cards'
    expect(overlap).toMatchObject({ unmatched: last ? 1 : 0, unclear: 0 })
    expect(await it.booked()).toEqual(['03 100', '15 700', ...last ? [] : ['16 900'], '28 500'])
  })
})

// Any payments on two cards, any answers, either file first. What counts afterwards differs from before by what the preview says, and by nothing else.
test.each(Array.from({ length: 16 }, (_, i) => i + 1))('no answer goes unseen, %i', async seed => {
  let state = seed
  const pick = (n: number) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return Math.floor(((state ^ state >>> 13) >>> 0) / 2 ** 32 * n) }
  const rows = Array.from({ length: 10 }, () => pay(3 + pick(8) * 3, 100 * (1 + pick(2)), ['甲店', '乙店'][pick(2)], pick(2) ? { account: '5432' } : {}))
  const edges = [pay(1, 10), pay(31, 10)]
  const bill: File = { format: 'a', rows: [...edges, ...rows], period: [on(1), on(31)], exported: '2026-02-01' }
  const file: File = { format: 'b', rows: [...edges, ...rows].map(row => ({ ...row, account: '' })), card: '9876' }
  const it = await books(credit)
  const files = seed % 2 ? [bill, file] : [file, bill]
  for (const item of files) await it.upload(item)
  const answers = async () => it.db.ownerCorrection.count({ where: { field: 'state', value: 'posted' } })
  for (const question of await it.questions()) {
    const action = ['captured', 'captured', 'not_charged', undefined][pick(4)]
    if (action) await it.inbox.act(question.id, { action } as never)
  }
  for (const next of seed % 2 ? [file, bill] : [bill]) {
    const [sum, said] = [await it.balance(), await answers()]
    const { once, removed, added } = await it.replace(next)
    expect({ removed, added }).toEqual({ removed: [], added: 0 })
    expect(await it.balance() - sum).toBe(once.reduce((all, row) => all + row.cents, 0))
    expect(said - await answers()).toBe(once.length)
  }
  expect((await it.cards())).toEqual([...edges, ...rows].map(row => `${row.day.slice(8)} ${row.account ?? '9876'} ${row.cents}`).sort())
})

test('a row that was left out is a question when the days come from its file, if the other card has an equal by then', async () => {
  const it = await books(credit)
  const bill = (...more: Payment[]): File => ({ format: 'a', rows: [pay(3, 100, '甲店'), ...more, pay(28, 500, '丁店')], period: [on(1), on(31)], exported: '2026-02-01' })
  const file: File = { format: 'b', rows: [pay(3, 100, '甲店', { account: '' }), pay(15, 300, '乙店', { account: '' }), pay(28, 500, '丁店', { account: '' })], card: '9876' }
  await it.upload(bill())
  expect(await it.upload(file)).toEqual([{ rows: 3, unmatched: 1, unclear: 0 }])
  await it.upload(bill(pay(15, 300, '乙店', { account: '5432' })))
  expect(await it.replace(file)).toMatchObject({ kept: 0, added: 1, removed: [], overlap: { unclear: 1 } })
  expect(await it.cards()).toEqual(['03 9876 -100', '15 5432 -300', '28 9876 -500'])
  expect(await it.questions()).toHaveLength(1)
})

test('a question on a day that the bill may have only in part goes with the row that it replaces', async () => {
  const it = await books(credit)
  // Without a period, the only payment of the supplementary card is on the first and last day of that card.
  const bill: File = { format: 'a', rows: [pay(3, 100, '甲店'), pay(15, 300, '乙店', { account: '5432' }), pay(28, 500, '丁店')] }
  await it.upload({ format: 'b', rows: bill.rows.map(row => ({ ...row, account: '' })), card: '9876' })
  expect(await it.upload(bill)).toMatchObject([{ unclear: 1 }])
  expect(await it.replace(bill)).toMatchObject({ kept: 1, added: 0, removed: [] })
  expect(await it.questions()).toEqual([])
  expect(await it.cards()).toEqual(['03 9876 -100', '15 5432 -300', '28 9876 -500'])
})

test('two cards that both formats print are two payments, also with the same amount', async () => {
  const { upload, booked, questions } = await books(credit)
  await upload(early('a', pay(3, 100), pay(15, 300, '乙店')))
  expect(await upload(late('b', pay(15, 300, '乙店', { account: '5432' }), pay(28, 500)))).toEqual([undefined])
  expect(await booked()).toEqual(['03 100', '15 300', '15 300', '28 500'])
  expect(await questions()).toEqual([])
})

test('a debit statement is of one account, so the same amount on another one is another payment', async () => {
  const { upload, booked, questions } = await books()
  await upload(early('a', pay(3, 100), pay(15, 300)))
  await upload({ ...late('b', pay(15, 300, '', { account: '' }), pay(28, 500, '', { account: '' })), card: '5432' })
  expect(await booked()).toEqual(['03 100', '15 300', '15 300', '28 500'])
  expect(await questions()).toEqual([])
})
