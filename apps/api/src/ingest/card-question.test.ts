import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../database'
import { CardInbox } from './card-question'
import { Imports } from './imports'
import { createIntake } from './intake'
import type { Provider, Row } from './providers/contract'
import { read } from './providers/engine'
import { tableProvider } from './providers/table'
import { day, money } from './providers/values'

jest.setTimeout(60_000)

/** Two formats of one bank: the first prints the number of the card, the second does not. Each has identities of its own. */
const format = (id: string): Provider => tableProvider({
  id, code: 'icbc', bank: '工商银行', product: 'debit', proves: [], columns: ['日期', '金额', '户名', '卡号'],
  printed: ({ text }) => ({ period: { from: text.split(' ')[0], to: text.split(' ')[1] }, exportedAt: '2026-03-01' }),
  row: (cell, _, line): Row => ({ line, date: day(cell('日期')), cents: money(cell('金额')), currency: 'CNY', account: cell('卡号'), text: { type: '', party: cell('户名'), note: '' } }),
  identity: ({ text }) => [id, text.party], role: () => 'unknown',
})
const formats = { numbered: format('icbc-debit-a'), silent: format('icbc-debit-csv-2') }
type Payment = [day: number, cents: number, party?: string]
type File = { format: keyof typeof formats; rows: Payment[]; card?: string; note?: string }
const january = [[2, -100, '示例书店'], [10, -200], [10, -200], [20, 5000, '示例公司']] satisfies Payment[]
const numbered = (card: string, rows: Payment[] = january): File => ({ format: 'numbered', rows, card })
const silent = (rows: Payment[] = january, note = ''): File => ({ format: 'silent', rows, note })

let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-card-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function books(password?: string) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const imports = new Imports(db, data, async (_name, bytes, given, cards = {}) => {
    if (given !== password) return { error: 'locked', passwordRequired: true }
    return { files: (JSON.parse(bytes.toString()) as File[]).map(file => {
      const hash = Buffer.from(JSON.stringify(file)).toString('hex').slice(-64).padStart(64, '0')
      // A short file covers its own days only, a long one the month.
      const days = file.rows.map(([n]) => `2026-01-${String(n).padStart(2, '0')}`).sort()
      const period = file.rows.length < 4 ? [days[0], days[days.length - 1]] : ['2026-01-01', '2026-01-31']
      return { hash, statement: read(formats[file.format], { kind: 'table', rows: [
        [period.join(' ')], ['日期', '金额', '户名', '卡号'],
        ...file.rows.map(([n, cents, party = '']) => [`2026-01-${String(n).padStart(2, '0')}`, (cents / 100).toFixed(2), party, file.card ?? '']),
      ] }, cards[hash]) }
    }) }
  }, createIntake(db, data).pipeline)
  const inbox = new CardInbox(db, imports)
  return {
    db, imports, inbox,
    upload: (...files: File[]) => imports.upload('示例.zip', Buffer.from(JSON.stringify(files))),
    questions: () => inbox.list(),
    answer: async (action: string, value?: string, at = 0) => inbox.act((await inbox.list())[at].id, { action, value }),
    /** Day, card and amount of everything that is booked. */
    booked: async () => (await db.posting.findMany({ where: { transaction: { state: 'posted', mergedIntoId: null }, accountId: { startsWith: 'bank:' } } }))
      .map(leg => `${leg.effectiveAt.slice(8, 10)} ${leg.accountId.split(':')[2]} ${leg.amountCents}`).sort(),
    status: async () => (await db.importBatch.findMany({ orderBy: { createdAt: 'asc' } })).map(batch => batch.status),
  }
}
type Books = Awaited<ReturnType<typeof books>>
const on = (card: string, rows: Payment[] = january) => rows.map(([n, cents]) => `${String(n).padStart(2, '0')} ${card} ${cents}`).sort()
async function nothing({ db }: Books) {
  for (const count of [db.transaction.count(), db.posting.count(), db.sourceRecord.count(), db.observation.count(), db.account.count(), db.balanceSnapshot.count()]) expect(await count).toBe(0)
}

test('a file without a card number books nothing until the owner says which card it is', async () => {
  const it = await books()
  const batch = await it.upload(silent())
  expect(batch).toMatchObject({ status: 'waiting_card', error: null, coverage: [{ name: '工商银行储蓄卡', parsed: 4 }] })
  await nothing(it)
  const [question] = await it.questions()
  expect(question).toMatchObject({ type: 'card', title: '这是哪张卡的账单？', batchId: batch.id, actions: [{ id: 'digits', input: 'text' }] })
  expect(question.detail).toContain('示例.zip · 工商银行储蓄卡 · 2026-01-01 至 2026-01-31 · 4 笔')
  // Nothing that was read is kept in the database.
  const stored = JSON.stringify(await it.db.importBatch.findMany())
  expect(stored).not.toContain('示例书店')
  // The same file once more changes nothing.
  expect(await it.upload(silent())).toMatchObject({ id: batch.id, status: 'waiting_card' })
  expect(await it.questions()).toHaveLength(1)
  await nothing(it)
})

test('digits of a card that is not in the books are asked twice, and can be corrected before anything is booked', async () => {
  const it = await books()
  await it.upload(silent())
  for (const value of ['', '55', '55001', '55a0', '5 50', undefined]) await expect(it.answer('digits', value)).rejects.toThrow('后四位')
  for (const action of ['card:5501', 'new:5501', 'new:', 'other']) await expect(it.answer(action)).rejects.toThrow()
  await it.answer('digits', '5501')
  await nothing(it)
  expect(await it.status()).toEqual(['waiting_card'])
  const [question] = await it.questions()
  expect(question.detail).toContain('账本里还没有尾号 5501 的工商银行储蓄卡')
  expect(question.actions.map(action => action.id)).toEqual(['new:5501', 'digits'])

  await it.answer('digits', ' ５５００ ')
  await nothing(it)
  // The first digits are forgotten.
  await expect(it.answer('new:5501')).rejects.toThrow()
  await it.answer('new:5500')
  expect(await it.status()).toEqual(['completed'])
  expect(await it.booked()).toEqual(on('5500'))
  expect((await it.db.account.findMany({ where: { id: { startsWith: 'bank:' } } })).map(account => [account.id, account.name, account.kind])).toEqual([['bank:工商银行:5500', '工商银行 5500', 'bank']])
  expect(JSON.parse((await it.db.importBatch.findFirstOrThrow()).coverage!)).toMatchObject([{ card: '5500' }])
  expect(await it.questions()).toEqual([])
  await expect(it.inbox.act(question.id, { action: 'digits', value: '5501' })).rejects.toThrow('already has a card')
  await expect(it.inbox.act('card:x:y', { action: 'digits', value: '5501' })).rejects.toThrow()
})

test('the only known card is offered and never assumed', async () => {
  const it = await books()
  await it.upload(numbered('9876', [[5, -700]]))
  await it.upload(silent())
  expect(await it.status()).toEqual(['completed', 'waiting_card'])
  expect(await it.booked()).toEqual(['05 9876 -700'])
  expect((await it.questions())[0].actions).toEqual([{ id: 'card:9876', label: '工商银行 9876', input: 'none', suggestion: null }, { id: 'digits', label: '确定', input: 'text', suggestion: null }])
  // It was another card. Nothing of it may touch the first one.
  await it.answer('digits', '1111')
  await it.answer('new:1111')
  expect(await it.booked()).toEqual([...on('1111'), '05 9876 -700'].sort())
  expect(await it.db.sourceRecord.findMany({ distinct: ['sourceAccount'], select: { sourceAccount: true }, orderBy: { sourceAccount: 'asc' } }))
    .toEqual([{ sourceAccount: 'icbc_debit:1111' }, { sourceAccount: 'icbc_debit:9876' }])
})

test.each(['numbered first', 'silent first'])('the same month with and without a number is booked once, %s', async order => {
  const it = await books()
  const files = [numbered('9876'), silent()]
  if (order === 'silent first') files.reverse()
  for (const file of files) {
    const batch = await it.upload(file)
    if (batch.status !== 'waiting_card') continue
    await it.answer('digits', '9876')
    if (order === 'silent first') await it.answer('new:9876')
  }
  expect(await it.status()).toEqual(['completed', 'completed'])
  expect(await it.booked()).toEqual(on('9876'))
  const batches = await it.db.importBatch.findMany({ orderBy: { createdAt: 'asc' } })
  expect(batches.map(batch => JSON.parse(batch.coverage!)[0].overlap)).toEqual([undefined, { rows: 4, unmatched: 0, unclear: 0 }])
})

test('the days of one card say nothing about another card of the same bank', async () => {
  const it = await books()
  await it.upload(numbered('9876'))
  await it.upload(numbered('1111', [[3, -50]]))
  await it.upload(silent())
  expect((await it.questions())[0].actions.map(action => action.id)).toEqual(['card:1111', 'card:9876', 'digits'])
  await it.answer('card:1111')
  // Both cards have equal payments on the same days, and both count.
  expect(await it.booked()).toEqual([...on('9876'), ...on('1111'), '03 1111 -50'].sort())
})

test('with two people, each card is named with its person', async () => {
  const it = await books()
  await it.upload(numbered('9876', [[5, -700]]))
  await it.upload(numbered('1111', [[6, -800]]))
  await it.db.account.update({ where: { id: 'bank:工商银行:1111' }, data: { personId: 2, personChosen: true, name: '工资卡' } })
  await it.upload(silent())
  expect((await it.questions())[0].actions.slice(0, 2).map(action => action.label)).toEqual(['工资卡 1111（家人）', '工商银行 9876（我）'])
  await it.answer('card:1111')
  expect(await it.db.account.findUnique({ where: { id: 'bank:工商银行:1111' } })).toMatchObject({ personId: 2, name: '工资卡' })
  expect(await it.booked()).toEqual([...on('1111').slice(0, 1), '05 9876 -700', '06 1111 -800', ...on('1111').slice(1)].sort())
})

test('a credit card of the bank is no answer for a debit card', async () => {
  const it = await books()
  await it.db.account.create({ data: { id: 'bank:工商银行:2222', name: '工商银行 2222', kind: 'liability' } })
  await it.db.account.create({ data: { id: 'bank:建设银行:3333', name: '建设银行 3333', kind: 'bank' } })
  await it.upload(silent())
  expect((await it.questions())[0].actions.map(action => action.id)).toEqual(['digits'])
  await expect(it.answer('card:2222')).rejects.toThrow('Unknown card')
  await expect(it.answer('card:3333')).rejects.toThrow('Unknown card')
})

test('another download of the same days is asked again and adds only what is new', async () => {
  const it = await books()
  await it.upload(silent())
  await it.answer('digits', '5500')
  await it.answer('new:5500')
  expect(await it.upload(silent())).toMatchObject({ status: 'completed' })
  expect(await it.upload(silent([...january, [25, -900]]))).toMatchObject({ status: 'waiting_card' })
  expect(await it.booked()).toEqual(on('5500'))
  await it.answer('card:5500')
  expect(await it.booked()).toEqual(on('5500', [...january, [25, -900]]))
})

test('an upload with several files waits as a whole, and each file has its own card', async () => {
  const it = await books()
  expect(await it.upload(numbered('9876', [[5, -700]]), silent(january, 'a'), silent([[7, -60]], 'b'))).toMatchObject({ status: 'waiting_card', coverage: [{ parsed: 4 }, { parsed: 1 }] })
  await nothing(it)
  expect(await it.questions()).toHaveLength(2)
  await it.answer('digits', '1111', 1)
  await it.answer('new:1111', undefined, 1)
  await nothing(it)
  expect(await it.questions()).toHaveLength(1)
  expect(await it.upload(numbered('9876', [[5, -700]]), silent(january, 'a'), silent([[7, -60]], 'b'))).toMatchObject({ status: 'waiting_card' })
  await it.answer('digits', '9876')
  await it.answer('new:9876')
  expect(await it.booked()).toEqual([...on('9876'), '05 9876 -700', '07 1111 -60'].sort())
})

test('a file with a password needs it again, and the answer is kept until then', async () => {
  const it = await books('synthetic')
  const { id } = await it.upload(silent())
  expect(await it.imports.password(id, 'wrong')).toMatchObject({ status: 'waiting_password' })
  expect(await it.imports.password(id, 'synthetic')).toMatchObject({ status: 'waiting_card' })
  await it.answer('digits', '5500')
  await it.answer('new:5500')
  expect(await it.status()).toEqual(['waiting_password'])
  await nothing(it)
  expect(await it.imports.password(id, 'synthetic')).toMatchObject({ status: 'completed' })
  expect(await it.booked()).toEqual(on('5500'))
})
