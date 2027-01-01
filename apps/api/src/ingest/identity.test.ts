import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { type Case, cases, type Dump, dump, type File, print, restore } from './identity.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { LoginInbox } from './logins'

jest.setTimeout(60_000)

/** Set only to write the results of version 1.0.0, see identity.test-helper.ts. */
const write = process.env.IDENTITY_WRITE
const folder = write ?? join(__dirname, 'identity')
const names = ['wechat', 'wechat-two-logins', 'alipay', 'alipay-two-logins', 'cmb-credit', 'cmb-daily-confirmed', 'cmb-debit', 'cgb-debit', 'everything']

let root: string
let template: string
let parse: typeof parseInWorker
let all: Record<string, Case>
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-identity-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
  parse = (jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }).parseInWorker
  all = await cases()
  if (write) mkdirSync(write, { recursive: true })
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function books(stored?: Dump) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(template, file)
  if (stored) restore(file, stored)
  // The markers of the two people depend on this key.
  mkdirSync(join(data, 'secrets'), { mode: 0o700 })
  writeFileSync(join(data, 'secrets/logins.key'), '5'.repeat(64) + '\n', { mode: 0o600 })
  const db = await connect('file:' + file)
  open.push(db)
  const { pipeline, categories } = createIntake(db, data)
  const imports = new Imports(db, data, parse, pipeline)
  const logins = new LoginInbox(db, pipeline, categories)
  return {
    upload: async (files: File[]) => {
      for (const [name, bytes] of files) {
        expect((await imports.upload(name, bytes)).error).toBe(null)
        // Only a nickname tells the two people of WeChat apart, so the owner says that the second one is somebody else.
        for (const { id } of await logins.list()) await logins.act(id, { action: 'login:new:2' })
      }
      expect(await db.importBatch.count({ where: { NOT: { status: 'completed' } } })).toBe(0)
    },
    dump: () => dump(file),
  }
}
const before = (name: string) => JSON.parse(readFileSync(join(folder, `${name}.before.json`), 'utf8')) as Dump
const after = (name: string) => JSON.parse(readFileSync(join(folder, `${name}.after.json`), 'utf8')) as Dump
const payments = (stored: Dump) => stored.transactions.filter(row => !String(row.id).endsWith(':fee')).length

test('every case is in the list', () => { expect(Object.keys(all)).toEqual(names) })

if (write) test.each(names)('writes %s', async name => {
  const { first, second } = all[name]
  const it = await books()
  await it.upload(first)
  writeFileSync(join(folder, `${name}.before.json`), print(it.dump()))
  await it.upload(second)
  writeFileSync(join(folder, `${name}.after.json`), print(it.dump()))
})
else describe.each(names)('%s', name => {
  test('a file is stored exactly as by version 1.0.0', async () => {
    const it = await books()
    await it.upload(all[name].first)
    expect(it.dump()).toEqual(before(name))
  })

  test('a file with old rows adds only the new ones to the books of version 1.0.0', async () => {
    const it = await books(before(name))
    expect(it.dump()).toEqual(before(name))
    await it.upload(all[name].second)
    const now = it.dump()
    expect(now).toEqual(after(name))
    expect(payments(now) - payments(before(name))).toBe(all[name].fresh)
  })
})
