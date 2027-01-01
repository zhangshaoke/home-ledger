import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zip } from '../fixtures.test-helper'
import icbc from './icbc-debit-csv-2/sample.test-helper'

let folder: string
beforeAll(() => { folder = mkdtempSync(join(tmpdir(), 'ledger-check-')) })
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const check = (name: string, bytes: Buffer, input = '') => {
  writeFileSync(join(folder, name), bytes)
  const { status, stdout, stderr } = spawnSync(process.execPath, ['dist/ingest/providers/check.js', join(folder, name)], { input, encoding: 'utf8' })
  return { status, stdout, stderr: stderr.replace(/^.*Warning.*$/gm, '').trim() }
}
const counts = `icbc-debit-csv-2 (工商银行储蓄卡)
  rows 14, no payment 0, unreadable 0
  checked against: balance, totals
  card-repayment out: 1
  interest in: 1
  investment out: 1
  person out: 1
  purchase out: 2
  refund in: 1
  reward in: 1
  salary in: 1
  unknown out: 1
  wallet in: 1
  wallet out: 3
`

test('a real statement is read with its counts only', async () => {
  const bytes = icbc.write(icbc.cells())
  expect(check('a.csv', bytes)).toEqual({ status: 0, stdout: counts, stderr: '' })
  const locked = await zip([{ name: 'a.csv', bytes }], 'synthetic')
  expect(check('a.zip', locked, 'synthetic\n')).toEqual({ status: 0, stdout: counts, stderr: 'Password:' })
  expect(check('a.zip', locked, 'wrong\n')).toMatchObject({ status: 1, stdout: 'Wrong or missing password\n' })
  expect(check('a.zip', locked)).toMatchObject({ status: 1 })
})

test('a broken one is refused without its content', () => {
  const cells = icbc.cells()
  expect(check('b.csv', icbc.write(cells.filter((_, i) => i !== 12)))).toEqual({ status: 1, stdout: expect.stringMatching(/^Not imported: 第 \d+ 行：余额和上一笔对不上/), stderr: '' })
  expect(spawnSync(process.execPath, ['dist/ingest/providers/check.js', '/nowhere/secret.csv'], { encoding: 'utf8' }).stderr.trim()).toBe('The file cannot be read (ENOENT)')
})
