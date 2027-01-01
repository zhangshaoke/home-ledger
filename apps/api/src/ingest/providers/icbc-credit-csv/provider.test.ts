import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../../database'
import { unpack } from '../../archive'
import { Imports } from '../../imports'
import { createIntake } from '../../intake'
import debit from '../icbc-debit-csv-2/sample.test-helper'
import credit from './sample.test-helper'

jest.setTimeout(60_000)

test('keeps the name of a person out of the row', async () => {
  const text = JSON.stringify(await unpack(credit.file, credit.write(credit.cells())))
  expect(text).toContain('示例分行银行卡中心')
  expect(text).not.toContain('测试甲')
})

test('without a card number the row says so', async () => {
  const cells = credit.cells()
  for (const silent of [cells.filter(row => !row[0].startsWith('卡号')), cells.map(row => row[0].startsWith('卡号') ? ['卡号:'] : row)]) {
    const { rows } = (await unpack(credit.file, credit.write(silent)))[0].statement
    expect(rows.length).toBe(14)
    expect(new Set(rows.map(row => row.method))).toEqual(new Set(['']))
  }
})

test('reads the totals under the name that the debit accounts use', async () => {
  const cells = credit.cells()
  const renamed = cells.map(row => row[0] === '合计金额' ? ['人民币合计', ...row.slice(1)] : row)
  const [one, two] = await Promise.all([cells, renamed].map(cells => unpack(credit.file, credit.write(cells))))
  expect(two[0].statement).toEqual(one[0].statement)
})

test.each([['the card first', [credit, debit]], ['the account first', [debit, credit]]])('a repayment from the account of the same bank is one transfer, %s', async (_, files) => {
  const root = await mkdtemp(join(tmpdir(), 'ledger-icbc-'))
  const url = 'file:' + join(root, 'ledger.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: url } })
  const db = await connect(url)
  try {
    const imports = new Imports(db, root, async (name, bytes) => ({ files: await unpack(name, bytes) }), createIntake(db, root).pipeline)
    for (const file of files) expect(await imports.upload(file.file, file.write(file.cells()))).toMatchObject({ status: 'completed', error: null })
    const rows = await db.transaction.findMany({ where: { kind: 'transfer', amountCents: 230_000n, mergedIntoId: null }, include: { postings: true } })
    expect(rows.map(row => row.postings.map(leg => [leg.accountId, Number(leg.amountCents)]).sort())).toEqual([[['bank:工商银行:5678', 230_000], ['bank:工商银行:9876', -230_000]]])
  } finally {
    await db.$disconnect()
    await rm(root, { recursive: true, force: true })
  }
})
