import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { csv, row, zip } from './fixtures.test-helper'
import { debitPdf } from './parsers/cmb-debit.test-helper'

jest.setTimeout(60_000)

let data: string
beforeAll(async () => {
  data = await mkdtemp(join(tmpdir(), 'ledger-compare-'))
  await mkdir(join(data, 'originals'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${join(data, 'ledger.db')}` } })
  const wechat = csv([row(), row({ id: 'second', amount: '5.00' })])
  const debit = (encrypted: boolean) => debitPdf([{ date: '2026-01-02', cents: -100, summary: '消费', party: '示例商户' }], { opening: 1000 }, encrypted ? { scheme: 'aes-128', user: 'example' } : undefined)
  const files: [string, Buffer | null][] = [['a.csv', wechat], ['b.pdf', debit(false)], ['c.pdf', debit(true)], ['d.zip', await zip([{ name: 'a.csv', bytes: wechat }], 'example')],
    ['e.csv', Buffer.from('no statement')], ['gone.csv', null]]
  const db = await connect('file:' + join(data, 'ledger.db'))
  for (const [filename, bytes] of files) {
    const id = createHash('sha256').update(bytes ?? '').digest('hex')
    if (bytes) await writeFile(join(data, 'originals', id), bytes)
    await db.importBatch.create({ data: { id, filename, status: 'completed' } })
  }
  await db.$disconnect()
})
afterAll(() => rm(data, { recursive: true, force: true }))

/** A checkout whose importer gives what this version gives, changed by a few lines of code. */
async function run(change: string) {
  const checkout = await mkdtemp(join(data, 'old-'))
  const folder = join(checkout, 'apps/api/dist/ingest')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'imports.js'), `const { parseInWorker } = require(${JSON.stringify(resolve('dist/ingest/imports.js'))})
    exports.parseInWorker = async (...input) => { const result = await parseInWorker(...input); ${change}; return result }`)
  const read = () => execFileSync('node', ['dist/ingest/compare.js', data, checkout], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  let text: string
  let code = 0
  try { text = read() } catch (error) { ({ stdout: text, status: code } = error as { stdout: string; status: number }) }
  return { text, code, counts: Object.fromEntries(text.trim().split('\n').map(line => line.split(': ')).map(([name, count]) => [name, Number(count)])) }
}

const same = { files: 6, same: 2, different: 0, 'refused by both': 1, 'not checked, has a password': 2, 'original is gone': 1, 'rows the same': 3, 'rows only in the old version': 0, 'rows only in the new version': 0 }

test('counts what both versions read, and prints nothing else', async () => {
  const { text, code, counts } = await run('')
  expect(counts).toEqual(same)
  expect(code).toBe(0)
  expect(text.replace(/^[a-z, ]+: \d+$/gm, '').trim()).toBe('')
})

test.each([
  ['one field of one row', "if (input[0] === 'a.csv') result.files[0].statement.rows[1].merchantRef = 'x'", { same: 1, different: 1, 'rows the same': 2, 'rows only in the old version': 1, 'rows only in the new version': 1 }],
  ['a missing row', "if (input[0] === 'a.csv') result.files[0].statement.rows.pop()", { same: 1, different: 1, 'rows the same': 2, 'rows only in the new version': 1 }],
  ['another order of the fields, which is part of the id', "if (input[0] === 'b.pdf') result.files[0].statement.rows[0] = Object.fromEntries(Object.entries(result.files[0].statement.rows[0]).reverse())",
    { same: 1, different: 1, 'rows the same': 2, 'rows only in the old version': 1, 'rows only in the new version': 1 }],
  ['a printed balance', "if (input[0] === 'b.pdf') result.files[0].statement.balances.opening++", { same: 1, different: 1 }],
  ['a file that only the new version reads', "if (input[0] === 'b.pdf') return { error: 'x', passwordRequired: false }", { same: 1, different: 1, 'rows the same': 2 }],
])('notices %s', async (_, change, counts) => {
  const result = await run(change)
  expect(result.counts).toEqual({ ...same, ...counts })
  expect(result.code).toBe(1)
})
