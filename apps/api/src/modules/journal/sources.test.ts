import type { FigureSource } from '@ledger/shared'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { createIntake } from '../../ingest/intake'
import { migrate } from '../../migrate'
import { createServices } from '../../services'
import { households, seedHousehold } from '../advice/households.test-helper'
import { ledgerTools } from '../mcp/tools'
import { JournalLedger } from './figures'
import { chooseFigures } from './source'

let root: string
const before = process.env.LEDGER_DATA_DIR
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-sources-'))
  migrate(join(root, 'seed.db'))
})
beforeEach(() => { jest.useFakeTimers({ now: Date.parse('2025-07-15T10:00:00+08:00'), doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'performance', 'hrtime'] }) })
afterEach(() => {
  jest.useRealTimers()
  if (before === undefined) delete process.env.LEDGER_DATA_DIR
  else process.env.LEDGER_DATA_DIR = before
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

/** What the names of the parts add to a bridge is the one thing that may differ. */
const bridge = ['named', 'unexplained', 'payments_with_two_dates', 'payments_of_unknown_accounts', 'rows_of_accounts_kept_by_hand', 'transfers_of_later_days']
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) => bridge.includes(key) ? undefined : typeof item === 'bigint' ? String(item) : item as unknown)) as unknown

it.each(Object.entries(households))('every page, finding and answer is the same from the journal and from the old sums: %s', async (_, household) => {
  const data = await mkdtemp(join(root, 'case-'))
  process.env.LEDGER_DATA_DIR = data
  await copyFile(join(root, 'seed.db'), join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  try {
    await seedHousehold(db, household)
    await db.account.create({ data: { id: 'in-transit', name: '在途', kind: 'clearing' } })
    const add = async (id: string, kind: string, day: string, cents: number, legs: [string, number, string?][], more: object = {}) => {
      await db.transaction.create({ data: { id, kind, state: 'posted', effectiveAt: day, amountCents: BigInt(cents), currency: 'CNY', counterparty: '合成' + id, description: '', ...more } })
      for (const [accountId, amount, on = day] of legs) await db.posting.create({ data: { transactionId: id, accountId, amountCents: BigInt(amount), currency: 'CNY', effectiveAt: on } })
    }
    await add('repaid', 'transfer', '2025-06-23', 50_000, [['card', -50_000], ['credit', 50_000, '2025-06-24']])
    await add('bought', 'expense', '2025-07-02', 7_700, [['credit', -7_700]])
    await add('two-dates', 'expense', '2025-06-30', 1_234, [['card', -1_234, '2025-07-01']])
    await add('nobody', 'expense', '2025-07-03', 4_321, [], { reason: 'unknown_funding_account' })
    await add('abroad', 'expense', '2025-07-04', 900, [], { currency: 'USD' })
    await add('sent', 'transfer', '2025-07-12', 60_000, [['card', -60_000], ['in-transit', 60_000]], { reason: 'unknown_transfer_counterpart' })
    await add('secret', 'expense', '2025-07-05', 8_800, [['card', -8_800]])
    await db.hiddenTransaction.create({ data: { transactionId: 'secret', hiddenAt: new Date() } })
    const services = createServices(db, createIntake(db, data))
    const { metrics, investments, advice, recurring, inbox } = services
    const accounts = (await metrics.read()).shownAccounts().map(({ id }) => id)
    const answers = async (source: FigureSource) => {
      await chooseFigures(source, data)
      expect((await metrics.read()) instanceof JournalLedger).toBe(source === 'journal')
      const result: Record<string, unknown> = {
        advice: await advice.view(), due: await recurring.next('2025-07-15', 14), inbox: await Promise.all(inbox.map(part => part.list())),
      }
      for (const month of ['2025-02', '2025-06', '2025-07']) {
        for (const period of ['month', 'quarter', 'year'] as const) result[`overview ${period} ${month}`] = await metrics.overview(period, month)
        result['accounts ' + month] = await metrics.accounts(month)
        result['investments ' + month] = await investments.overview(month)
        const ledger = await metrics.read()
        for (const kind of ['income', 'expense', 'transfer'] as const) result[`categories ${kind} ${month}`] = ledger.categorySummary(month, kind)
        result['category ' + month] = ledger.categoryDetail('housing', month)
        for (const id of accounts) result[`account ${id} ${month}`] = await metrics.account(id, month)
      }
      for (const tool of ledgerTools(services)) {
        const inputs = tool.name === 'explain_balance' ? accounts.filter(id => id !== 'invest').flatMap(account => ['2025-03-31', '2025-07-15'].map(date => ({ account, date, months: 6 })))
          : tool.name === 'get_transaction' ? ['repaid', 'two-dates', 'sent'].map(id => ({ id })) : [{}]
        for (const input of inputs) {
          const { text, isError } = await tool.answer(tool.input.parse(input))
          expect([tool.name, isError]).toEqual([tool.name, undefined])
          const { from, to, ...answer } = JSON.parse(text) as Record<string, unknown>
          // Only the journal knows from where to where a payment went.
          expect([tool.name, Boolean(from && to)]).toEqual([tool.name, tool.name === 'get_transaction' && source === 'journal'])
          result[`${tool.name} ${JSON.stringify(input)}`] = answer
        }
      }
      return result
    }
    const [sums, journal] = [await answers('sums'), await answers('journal')]
    expect(Object.keys(sums).length).toBeGreaterThan(60)
    expect(plain(journal)).toEqual(plain(sums))
    // The parts that differ are there, so the comparison above saw them.
    expect(sums['overview month 2025-06']).toMatchObject({ netWorth: { bridge: { named: [], unexplained: { cents: 1_234 } } } })
    expect(journal['overview month 2025-06']).toMatchObject({ netWorth: { bridge: { named: [{ key: 'timing', value: { cents: 1_234 } }], unexplained: { cents: 0 } } } })
  } finally { await db.$disconnect() }
}, 60_000)
