import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { nodes } from '../../modules/categories/taxonomy'
import { type Cards, unpack as unpackHere } from '../archive'
import { CardInbox } from '../card-question'
import { csv, row, wechatHeader } from '../fixtures.test-helper'
import { Imports } from '../imports'
import { createIntake } from '../intake'
import { bankName } from '../login-accounts'
import { IntakeError, type Statement } from '../parser'
import { readCsv } from '../readers'
import { builtUnpack } from '../unpack.test-helper'
import { bookingOf } from './booking'
import { roles } from './contract'
import { find } from './engine'
import { providers, sourceOf, stored } from './index'
import type { Sample } from './sample.test-helper'

jest.setTimeout(60_000)

const all = readdirSync(__dirname, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== 'generated').map(entry => entry.name).sort()
// The formats of version 1.0 have tests of their own.
const old = ['alipay-wallet-csv', 'cgb-debit-pdf', 'cmb-credit-daily', 'cmb-credit-mail', 'cmb-debit-pdf', 'wechat-wallet-csv']
const folders = all.filter(name => !old.includes(name))

const built = providers.some(provider => provider.kind === 'pages') ? builtUnpack() : undefined
afterAll(() => built?.close())
const unpack = (name: string, bytes: Buffer, cards?: Cards) => /\.pdf$/i.test(name) ? built!.unpack(name, bytes, undefined, cards) : unpackHere(name, bytes, undefined, [], cards)
/** What the owner answers for a file that prints no card number. */
const card = '5500'
const parse = async (name: string, bytes: Buffer): Promise<Statement> => (await unpack(name, bytes))[0].statement
/** What counts of a file, wherever its rows stand. */
const content = ({ rows, ...statement }: Statement) => ({ ...statement, rows: rows.map(row => ({ ...row, origin: undefined })) })

test('the generated list has every folder', () => {
  expect(providers.map(provider => provider.id)).toEqual(folders)
  expect(stored.map(provider => provider.id)).toEqual(old)
  // One source is one product of one bank, in the older formats as well.
  const products = [...providers.map(item => ({ ...item, source: sourceOf(item) })), ...stored]
  const count = (values: string[]) => new Set(values).size
  expect(count(products.map(({ source, bank, product }) => source + bank + product))).toBe(count(products.map(({ source }) => source)))
  expect(count(products.map(({ bank, product }) => bank + product))).toBe(count(products.map(({ source }) => source)))
})

test('no provider knows a file of a wallet', () => {
  for (const file of [csv([row()]), csv([row()], { alipay: true })]) expect(find({ kind: 'table', rows: readCsv(file) })).toBeUndefined()
  expect(find({ kind: 'table', rows: [wechatHeader] })).toBeUndefined()
})

test('every role is booked under a category of the ledger', () => {
  const names = new Set([...nodes.values()].map(node => node.name))
  // A shop books like a debit card.
  for (const product of ['debit', 'credit'] as const) for (const role of roles) for (const direction of ['收入', '支出']) {
    const { kind, category } = bookingOf(product, { role, direction })
    if (kind !== 'transfer' && category && category !== '转账汇款') expect([role, names.has(category)]).toEqual([role, true])
  }
})

describe.each(folders)('%s', id => {
  const folder = join(__dirname, id)
  const provider = providers.find(provider => provider.id === id)!
  let sample: Sample
  let whole: string[][]
  let lines: number[]
  /** The same lines by account. */
  let accounts: Map<string, number[]>
  const readCells = async (cells: string[][]) => parse(sample.file, await sample.write(cells))
  const rejected = async (what: string, cells: string[][]) => {
    const error = await readCells(cells).then(() => undefined, error => error)
    expect([what, error instanceof IntakeError]).toEqual([what, true])
    // The message is shown and logged, so it must not repeat an amount or a name of the file.
    for (const cell of cells.flat()) if (/^\d+\.\d\d$/.test(cell)) expect(error.message).not.toContain(cell)
  }
  beforeAll(async () => {
    sample = ((await import(join(folder, 'sample.test-helper'))) as { default: Sample }).default
    whole = sample.cells()
    // The rows of a PDF are numbered from 1. In the cells of its sample they follow the column names.
    const above = provider.kind === 'pages' ? whole.findIndex(row => sample.amounts.every(name => row.includes(name))) + 1 : 0
    const { rows } = await readCells(whole)
    lines = rows.map(row => row.origin!.line + above)
    accounts = new Map()
    for (const row of rows) {
      const account = `${row.method} ${row.card!.currency}`
      accounts.set(account, [...accounts.get(account) ?? [], row.origin!.line + above])
    }
  })

  test('has a complete folder and a fixed name', () => {
    expect(id).toMatch(new RegExp(`^${provider.code}-${provider.product}-[a-z0-9]+(?:-\\d+)?$`))
    expect(provider.code).toMatch(/^[a-z0-9]+$/)
    expect(bankName(provider.bank)).toBe(provider.bank)
    expect(provider.confirmed ?? '2026-01').toMatch(/^20\d\d-(?:0[1-9]|1[0-2])$/)
    expect(existsSync(join(folder, 'README.md'))).toBe(true)
  })

  test('uses only the contract and its helpers', () => {
    const imports = [...readFileSync(join(folder, 'provider.ts'), 'utf8').matchAll(/(?:from\s+|import\s*\(?\s*|require\s*\(\s*)'([^']+)'/g)].map(match => match[1])
    expect(imports.filter(name => !['../contract', '../pages', '../table', '../values'].includes(name))).toEqual([])
  })

  test('reads its sample as expected.json says', async () => {
    const file = join(folder, 'expected.json')
    const text = JSON.stringify(await readCells(whole), null, 2) + '\n'
    if (!existsSync(file)) {
      writeFileSync(file, text)
      throw new Error('expected.json was missing. It is written now: read every line of it and run the test again.')
    }
    expect(JSON.parse(text)).toEqual(JSON.parse(readFileSync(file, 'utf8')))
  })

  test('reads the same rows below one more title line', async () => {
    if (provider.kind === 'pages' || sample.columns) return
    expect(content(await readCells([['示例说明'], ...whole]))).toEqual(content(await readCells(whole)))
  })

  test('rejects a file with one column more, less or renamed', async () => {
    if (sample.columns) {
      for (const line of lines) for (const change of [(cells: string[]) => cells.slice(0, -1), (cells: string[]) => [...cells, '1.00']]) {
        await rejected(`line ${line}`, whole.map((row, i) => i === line - 1 ? change(row) : row))
      }
      return
    }
    const at = whole.findIndex(row => sample.amounts.every(name => row.includes(name)))
    const header = whole[at]
    const change = (cells: string[]) => whole.map((row, i) => i === at ? cells : row)
    await rejected('renamed', change(header.map(name => name === sample.amounts[0] ? '示例列' : name)))
    await rejected('less', change(header.map(name => name === sample.amounts[0] ? '' : name)))
    await rejected('more', change([...header, '示例列']))
  })

  test('rejects every row that is cut or unreadable', async () => {
    const header = sample.columns ?? whole.find(row => sample.amounts.every(name => row.includes(name)))!
    for (const line of lines) {
      const change = (cells: string[]) => whole.map((row, i) => i === line - 1 ? cells : row)
      const cells = whole[line - 1]
      await rejected(`line ${line} cut`, change(cells.slice(0, header.indexOf(sample.amounts[0]))))
      for (const name of sample.amounts) {
        const column = header.indexOf(name)
        if (cells[column]) await rejected(`line ${line} ${name}`, change(cells.map((cell, i) => i === column ? cell + 'x' : cell)))
      }
    }
  })

  test('notices every missing, repeated or changed row as far as the file proves it', async () => {
    if (!provider.proves.length) return
    const header = sample.columns ?? whole.find(row => sample.amounts.every(name => row.includes(name)))!
    // Without totals or a count, nothing can show that the file begins or ends too early.
    // Every account in the file has balances of its own.
    const inner = [...accounts.values()].flatMap(own => own.sort((a, b) => a - b).slice(1, -1))
    for (const line of provider.proves.some(proof => proof !== 'balance') ? lines : inner) {
      const cells = whole[line - 1]
      await rejected(`line ${line} missing`, whole.filter((_, i) => i !== line - 1))
      await rejected(`line ${line} twice`, whole.flatMap((row, i) => i === line - 1 ? [row, row] : [row]))
      // Only totals prove the amount of the oldest row, because no balance stands before it.
      if (!provider.proves.includes('totals') && !(provider.proves.includes('balance') && inner.includes(line))) continue
      for (const name of sample.amounts) {
        const column = header.indexOf(name)
        if (!cells[column]) continue
        const changed = cells[column].replace(/\d(?=\D*$)/, digit => String((Number(digit) + 1) % 10))
        await rejected(`line ${line} ${name} changed`, whole.map((row, i) => i === line - 1 ? cells.map((cell, i) => i === column ? changed : cell) : row))
      }
    }
  })

  test('rejects the broken files of its own', async () => {
    for (const [what, cells] of Object.entries(sample.rejects ?? {})) await rejected(what, cells)
  })

  test('keeps no long number', async () => {
    const text = JSON.stringify((await readCells(whole)).rows.map(row => ({ ...row, providerId: '', merchantRef: '' })))
    expect(text).not.toMatch(/\d{9,}/)
  })

  describe('in the books', () => {
    let root: string
    let template: string
    const open: Awaited<ReturnType<typeof connect>>[] = []
    beforeAll(async () => {
      root = await mkdtemp(join(tmpdir(), 'ledger-provider-'))
      template = join(root, 'migrated.db')
      execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
    })
    afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
    afterAll(async () => { await rm(root, { recursive: true, force: true }) })

    async function books(...files: string[][][]) {
      const data = await mkdtemp(join(root, 'case-'))
      await copyFile(template, join(data, 'ledger.db'))
      const db = await connect('file:' + join(data, 'ledger.db'))
      open.push(db)
      const imports = new Imports(db, data, async (name, bytes, _password, cards) => ({ files: await unpack(name, bytes, cards) }), createIntake(db, data).pipeline)
      const questions = new CardInbox(db, imports)
      for (const cells of files) {
        const batch = await imports.upload(sample.file, await sample.write(cells))
        if (batch.status === 'waiting_card') for (const input of [{ action: 'digits', value: card }, { action: `new:${card}` }]) {
          const [question] = await questions.list()
          if (question) await questions.act(question.id, input)
        }
        expect(await db.importBatch.findUnique({ where: { id: batch.id } })).toMatchObject({ status: 'completed', error: null })
      }
      const transactions = await db.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: { orderBy: { accountId: 'asc' } } } })
      return { db, rows: transactions.map(({ postings, ...item }) => ({
        ...item, mergedIntoId: null, postings: postings.map(({ accountId, amountCents }) => [accountId, String(amountCents)]), amountCents: String(item.amountCents), originalAmountCents: String(item.originalAmountCents) })) }
    }

    test('moves exactly the printed amounts', async () => {
      const statement = await readCells(whole)
      const { db, rows } = await books(whole)
      expect(rows.length).toBe(statement.rows.length)
      if (provider.product === 'shop') {
        // A shop has no account of its own in the books. Every row stands for its printed amount, and a known way of payment moves it.
        expect(rows.map(row => `${row.effectiveAt} ${row.amountCents}`).sort()).toEqual(statement.rows.map(row => `${row.date} ${row.cents}`).sort())
        for (const { kind, amountCents, postings } of rows) expect(postings).toEqual(kind === 'transfer' ? [[expect.any(String), expect.any(String)], [expect.any(String), expect.any(String)]]
          : postings.length ? [[expect.any(String), kind === 'expense' ? `-${amountCents}` : amountCents]] : [])
        expect(new Set((await db.sourceRecord.findMany()).map(record => record.sourceAccount))).toEqual(new Set([sourceOf(provider)]))
        for (const item of rows.filter(row => row.kind === 'transfer')) expect(item.postings.reduce((sum, [, cents]) => sum + Number(cents), 0)).toBe(0)
        return
      }
      const accounts = await db.account.findMany({ where: { kind: { not: 'clearing' }, id: { startsWith: `bank:${provider.bank}:` } }, include: { postings: true } })
      expect(new Set(accounts.map(account => account.kind))).toEqual(new Set([provider.product === 'credit' ? 'liability' : 'bank']))
      const records = await db.sourceRecord.findMany()
      expect(new Set(records.map(record => record.sourceAccount))).toEqual(new Set(statement.rows.map(row => `${sourceOf(provider)}:${row.method || card}`)))
      const moved = accounts.flatMap(account => account.postings).reduce((sum, leg) => sum + Number(leg.amountCents), 0)
      expect(moved).toBe(statement.rows.reduce((sum, row) => sum + (row.direction === '收入' ? row.cents : -row.cents), 0))
      for (const item of rows.filter(row => row.kind === 'transfer')) expect(item.postings.reduce((sum, [, cents]) => sum + Number(cents), 0)).toBe(0)
    })

    test('has the same rows after two overlapping files in both orders', async () => {
      const days = [...new Set((await readCells(whole)).rows.map(row => row.date.slice(0, 10)))].sort()
      const [early, late] = [Math.floor(days.length / 3), Math.ceil(days.length * 2 / 3)]
      const halves = [sample.cells(undefined, days[late]), sample.cells(days[early])]
      const { rows } = await books(whole)
      expect((await books(...halves)).rows).toEqual(rows)
      expect((await books(...halves.reverse())).rows).toEqual(rows)
      expect((await books(halves[0], whole)).rows).toEqual(rows)
    })
  })
})
