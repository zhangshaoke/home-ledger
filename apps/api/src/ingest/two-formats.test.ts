import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { CardInbox } from './card-question'
import { type Dump, type File, restore } from './identity.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { cardRow, dailyMail, mail, section } from './parsers/cmb-credit.test-helper'
import { debitPdf, type DebitRow } from './parsers/cmb-debit.test-helper'
import { csvBytes, yuan } from './providers/sample.test-helper'

// An account of 招商银行 in two formats: the one that version 1.0 read, and the CSV. Nothing may be booked twice or get lost.
jest.setTimeout(60_000)

let root: string
let template: string
let parse: typeof parseInWorker
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-formats-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
  parse = (jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }).parseInWorker
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

/** old: the stored books of version 1.0.0 to begin with, see identity.test.ts. */
async function books(old?: string) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(template, file)
  if (old) restore(file, JSON.parse(readFileSync(join(__dirname, 'identity', `${old}.before.json`), 'utf8')) as Dump)
  const db = await connect('file:' + file)
  open.push(db)
  const { matching, categories, pipeline } = createIntake(db, data)
  const imports = new Imports(db, data, parse, pipeline)
  const cards = new CardInbox(db, imports)
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  return {
    db, inbox,
    async upload([name, bytes]: File, card = '5500') {
      const batch = await imports.upload(name, bytes)
      expect(batch.error).toBe(null)
      for (const { id, actions } of await cards.list()) {
        if (actions.some(item => item.id === `card:${card}`)) await cards.act(id, { action: `card:${card}` })
        else {
          await cards.act(id, { action: 'digits', value: card })
          await cards.act(id, { action: `new:${card}` })
        }
      }
      const stored = (await imports.list(1)).concat((await imports.daily()).batches).find(item => item.id === batch.id)!
      expect(stored.status).toBe('completed')
      return stored.coverage[0]
    },
    /** Every payment that counts, by its card leg. */
    async payments() {
      const rows = await db.transaction.findMany({ where: { mergedIntoId: null }, include: { postings: true } })
      return rows.map(row => `${row.effectiveAt.slice(0, 10)} ${row.state === 'posted' ? '' : row.state + ' '}${row.postings.filter(leg => leg.accountId.startsWith('bank:')).map(leg => `${leg.accountId.slice(5)} ${Number(leg.amountCents)}`).join(' ')}`).sort()
    },
  }
}

// The bill of identity.test-helper.ts as CSV: every row in yuan, and what is new.
type Row = [paid: string, posted: string, name: string, cents: number, card?: string]
const same: Row[] = [
  ['01/05', '01/06', '支付宝-示例奶茶', 2_100], ['01/08', '01/09', '示例加油站', 20_000], ['01/08', '01/09', '示例加油站', 20_000],
  ['01/10', '01/10', '示例停车', 1_000, '1234'], ['', '01/12', '掌上生活还款', -50_000], ['', '01/13', '示例商户退款', -3_000],
]
const before: Row = ['01/03', '01/04', '示例书店', 500]
const after: Row = ['01/18', '01/20', '示例书店', 5_500]
const csv = (rows: Row[]): File => ['bill.csv', csvBytes([['招商银行信用卡对账单（个人消费卡账户 2026年01月）'], ['交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地金额'],
  ...rows.map(([paid, posted, name, cents, card = '8848']) => [paid, posted, name, yuan(cents), card, yuan(cents)])])]
const mailRow = ([paid, posted, name, cents, card]: Row) => cardRow({ date: (paid || posted).replace('/', ''), posted: posted.replace('/', ''), name, amount: `¥${yuan(cents)}`, card })
const bill = (rows: Row[] = same): File => ['bill.eml', mail(section(rows.map(mailRow)))]

describe('credit card: the mail and the CSV', () => {
  const wanted = ['2026-01-03 招商银行:8848 -500', '2026-01-05 招商银行:8848 -2100', '2026-01-08 招商银行:8848 -20000', '2026-01-08 招商银行:8848 -20000', '2026-01-10 招商银行:8848 -1000',
    '2026-01-11 招商银行:8848:USD -1234', '2026-01-12 招商银行:8848 50000', '2026-01-13 招商银行:8848 3000', '2026-01-18 招商银行:8848 -5500']

  test('the CSV adds to the books of version 1.0.0 only what the mail does not cover', async () => {
    const it = await books('cmb-credit')
    expect(await it.upload(csv([before, ...same, after]))).toMatchObject({ name: '招行信用卡', overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
    // The same again, in a file with other bytes.
    await it.upload(csv([before, ...same, after, ['01/20', '01/21', '示例书店', 100]]))
    expect(await it.payments()).toEqual([...wanted, '2026-01-20 招商银行:8848 -100'])
  })

  test('the CSV alone uses the one account of all cards', async () => {
    const it = await books()
    await it.upload(csv(same))
    expect(await it.db.account.findMany({ where: { id: { startsWith: 'bank:' } }, select: { id: true, name: true, kind: true } })).toEqual([{ id: 'bank:招商银行:8848', name: '招商银行信用卡 8848', kind: 'liability' }])
  })

  test('the mail of version 1.1 covers the same days', async () => {
    const it = await books()
    await it.upload(bill())
    expect(await it.upload(csv([before, ...same, after]))).toMatchObject({ overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted.filter(row => !row.includes('USD')))
  })

  test('the mail after the CSV is kept unbooked with a notice, and brings only what the CSV does not have', async () => {
    const it = await books()
    await it.upload(csv([before, ...same, after]))
    const mailed: File = ['bill.eml', mail(section(same.map(mailRow)) + section([cardRow({ date: '0111', posted: '0112', name: 'EXAMPLE SHOP', amount: '$12.34', country: 'US', original: '12.34' })], 'USD'))]
    expect(await it.upload(mailed)).toMatchObject({ overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
    expect(await it.db.sourceRecord.count()).toBe(9)
  })

  test.each([['mail', ''], ['CSV', ''], ['mail', '8848'], ['CSV', '8848']])('a repayment without a card in the mail is the same one, first the %s, and the CSV prints "%s"', async (first, card) => {
    const without = (rows: Row[], printed: string) => rows.map(([paid, posted, name, cents, own]): Row => [paid, posted, name, cents, cents < 0 ? printed : own])
    const it = await books()
    const files = [bill(without(same, '')), csv(without(same, card))]
    if (first === 'CSV') files.reverse()
    await it.upload(files[0], '8848')
    expect(await it.upload(files[1], '8848')).toMatchObject({ overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted.filter(row => !/USD|01-03|01-18/.test(row)))
  })

  test('a row that the mail does not have on its days is named, and not booked', async () => {
    const it = await books('cmb-credit')
    const payments = await it.payments()
    expect(await it.upload(csv([...same, ['01/10', '01/11', '示例书店', 800]]))).toMatchObject({ overlap: { rows: 7, unmatched: 1, unclear: 0 } })
    expect(await it.payments()).toEqual(payments)
  })

  test('a month that only the CSV has is booked, and its last day is asked when the names differ', async () => {
    const it = await books()
    await it.upload(csv([before, ...same]))
    // The last day of the CSV can be incomplete. Here the mail has another name for the same amount, and an amount of its own.
    const other: Row = ['01/13', '01/13', '示例换了名字', -3_000]
    expect(await it.upload(bill([other, ['01/12', '01/13', '示例书店', 900]]))).toMatchObject({ overlap: { rows: 0, unmatched: 0, unclear: 1 } })
    const open = (await it.payments()).filter(row => /01-1[23]/.test(row))
    expect(open).toEqual(['2026-01-12 招商银行:8848 -900', '2026-01-12 招商银行:8848 50000', '2026-01-13 unresolved 招商银行:8848 3000', '2026-01-13 招商银行:8848 3000'])
    const question = (await it.inbox.list()).find(item => item.actions.some(action => action.label === '是同一笔，不再记'))!
    await it.inbox.act(question.id, { action: question.actions.find(action => action.label === '是另一笔，记下来')!.id })
    expect((await it.payments()).filter(row => row.startsWith('2026-01-13'))).toEqual(['2026-01-13 招商银行:8848 3000', '2026-01-13 招商银行:8848 3000'])
    // The same mail in other bytes changes nothing.
    const again = bill([other])
    await it.upload(['again.eml', mail(section([other, ['01/12', '01/13', '示例书店', 900] as Row].map(mailRow)), undefined, true)])
    expect(await it.db.sourceRecord.count()).toBe(9)
    // The question is no part of its id: in books without the CSV it is the same row.
    const plain = await books()
    await plain.upload(again)
    const [{ id }] = await plain.db.sourceRecord.findMany()
    expect(await it.db.sourceRecord.count({ where: { id } })).toBe(1)
  })

  test('a row that another mail has is no other format of it', async () => {
    const it = await books()
    await it.upload(bill([after]))
    await it.upload(csv([['01/24', '01/25', '示例甲店', 100]]))
    // The next bill has the same shop, day of payment and amount once more.
    expect(await it.upload(bill([['01/18', '01/25', '示例书店', 5_500]]))).not.toHaveProperty('overlap')
    expect(await it.payments()).toEqual(['2026-01-18 招商银行:8848 -5500', '2026-01-18 招商银行:8848 -5500', '2026-01-24 招商银行:8848 -100'])
  })

  test('a row of the daily mail is confirmed by the bill, not taken for a row of the CSV', async () => {
    const it = await books()
    await it.upload(['cmb-daily.eml', dailyMail('2026-01-18', [{ time: '10:11:12', amount: 'CNY 55.00', name: '示例书店' }])])
    await it.upload(csv([['01/19', '01/20', '示例甲店', 100]]))
    expect(await it.upload(bill([after]))).not.toHaveProperty('overlap')
    expect(await it.db.sourceRecord.count({ where: { confirmedById: { not: null } } })).toBe(1)
    expect(await it.payments()).toEqual(['2026-01-18 招商银行:8848 -5500', '2026-01-19 招商银行:8848 -100'])
  })

  test('a payment that the bill and the daily mail have is one payment, so a second equal row of the CSV is named', async () => {
    const it = await books()
    await it.upload(['cmb-daily.eml', dailyMail('2026-01-18', [{ time: '10:11:12', amount: 'CNY 55.00', name: '示例书店' }])])
    await it.upload(bill([after]))
    expect(await it.upload(csv([after, after]))).toMatchObject({ overlap: { rows: 2, unmatched: 1, unclear: 0 } })
    expect(await it.payments()).toEqual(['2026-01-18 招商银行:8848 -5500'])
  })

  test.each([['before', 0], ['after', 1]])('the daily mail %s the CSV is the same payments', async (_, first) => {
    const daily: File = ['cmb-daily.eml', dailyMail('2026-01-08', [{ time: '10:11:12', amount: 'CNY 200.00', name: '示例加油站' }, { time: '10:11:12', amount: 'CNY 200.00', name: '示例加油站' }])]
    // A day on which the bill books something else. The mail of a day covers nothing.
    const other: File = ['cmb-daily.eml', dailyMail('2026-01-12', [{ time: '10:00:00', amount: 'CNY 7.00', name: '示例药店' }])]
    const it = await books()
    const files = [[daily, other], [csv(same)]]
    for (const i of [first, 1 - first]) for (const file of files[i]) await it.upload(file)
    await it.upload(bill())
    expect(await it.payments()).toEqual([...wanted.filter(row => !/USD|01-03|01-18/.test(row)), '2026-01-12 招商银行:8848 -700'].sort())
    // The mail knows the time.
    expect(await it.db.transaction.count({ where: { effectiveAt: '2026-01-08 10:11:12' } })).toBe(2)
  })
})

describe('debit card: the PDF and the CSV', () => {
  // The same statement as in identity.test-helper.ts, and what happened after the PDF was made on 2026-01-20.
  const rows: DebitRow[] = [
    { date: '2026-01-05', cents: -2_000, summary: '快捷支付', party: '财付通-示例面馆' }, { date: '2026-01-08', cents: 29_970, summary: '银联代付', party: '财付通-零钱提现' },
    { date: '2026-01-09', cents: -10_000, summary: '转账汇款', party: '测试甲 6225880011119999' }, { date: '2026-01-09', cents: 10_000, summary: '汇入汇款', party: '测试乙' },
    { date: '2026-01-09', cents: -10_000, summary: '转账汇款', party: '测试甲 6225880011119999' }, { date: '2026-01-12', cents: -50_000, summary: '信用卡自动还款', party: '' },
    { date: '2026-01-15', cents: 1_000_000, summary: '代发工资', party: '示例公司' }, { date: '2026-01-20', cents: -300_000, summary: '贷款还款', party: '示例银行客户零售贷款专户' },
  ]
  // Equal to a row of the PDF in everything but the balance.
  const later: DebitRow[] = [{ date: '2026-01-20', cents: -300_000, summary: '贷款还款', party: '示例银行客户零售贷款专户' }, { date: '2026-01-21', cents: 321, summary: '账户结息', party: '' }]
  const opening = 1_000_000
  const all = [...rows, ...later]
  const file = (from: number, to = all.length): File => {
    let balance = opening + all.slice(0, from).reduce((sum, row) => sum + row.cents, 0)
    return ['records.csv', csvBytes([['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要'],
      ...all.slice(from, to).map(row => [row.date, 'CNY', yuan(row.cents), yuan(balance += row.cents), String(row.summary), String(row.party), ''])])]
  }
  const pdf: File = ['a.pdf', debitPdf(rows, { opening, period: ['2026-01-01', '2026-01-20'] })]
  const wanted = all.map(row => `${row.date} 招商银行:5500 ${row.cents}`).sort()

  test('the CSV adds to the books of version 1.0.0 what the balances prove to be new', async () => {
    const it = await books('cmb-debit')
    expect(await it.upload(file(2))).toMatchObject({ name: '招行储蓄卡', overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
  })

  test('the PDF after the CSV brings only the days before it', async () => {
    const it = await books()
    await it.upload(file(3))
    // 2026-01-09 is in the CSV only in part: of three equal looking rows it has two, and the balances tell which.
    expect(await it.upload(pdf)).toMatchObject({ overlap: { rows: 5, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
    expect(await it.db.observation.count({ where: { payload: { contains: '"origin"' } } })).toBe(7)
    expect(await it.db.observation.count()).toBe(10)
  })

  test('another card of the bank is another account', async () => {
    const it = await books('cmb-debit')
    expect(await it.upload(file(2), '6600')).not.toHaveProperty('overlap')
    expect((await it.payments()).filter(row => row.includes(':6600'))).toHaveLength(8)
  })
})
