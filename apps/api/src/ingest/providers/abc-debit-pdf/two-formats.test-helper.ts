import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../../database'
import { type Cards, unpack as unpackHere } from '../../archive'
import { CardInbox } from '../../card-question'
import { Imports } from '../../imports'
import { createIntake } from '../../intake'
import { builtUnpack } from '../../unpack.test-helper'
import type { Overlap } from '../overlap'
import type { Sample } from '../sample.test-helper'

/** What both formats of a bank have to agree on: the same payments in both of them are in the books once. */
export function twoFormats(own: Sample, other: Sample, card: string, days: { early: string; late: string }) {
  let root: string
  let template: string
  const built = builtUnpack()
  const open: Awaited<ReturnType<typeof connect>>[] = []
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'ledger-formats-'))
    template = join(root, 'migrated.db')
    execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
  })
  afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
  afterAll(async () => {
    await built.close()
    await rm(root, { recursive: true, force: true })
  })

  const unpack = (name: string, bytes: Buffer, password?: string, cards?: Cards) =>
    /\.pdf$/i.test(name) ? built.unpack(name, bytes, password, cards) : unpackHere(name, bytes, password, [], cards)
  const read = async (sample: Sample, cells = sample.cells()) => (await unpack(sample.file, await sample.write(cells)))[0]
  /** The rows of a file after the owner has said which card it is, if the file does not. */
  const rowsOf = async (sample: Sample) => {
    const bytes = await sample.write(sample.cells())
    const [{ hash, statement }] = await unpack(sample.file, bytes)
    return statement.rows.some(row => !row.method) ? (await unpack(sample.file, bytes, undefined, { [hash]: card }))[0].statement.rows : statement.rows
  }

  async function books(...files: [Sample, string?, string?][]) {
    const data = await mkdtemp(join(root, 'case-'))
    await copyFile(template, join(data, 'ledger.db'))
    const db = await connect('file:' + join(data, 'ledger.db'))
    open.push(db)
    const imports = new Imports(db, data, async (name, bytes, password, cards) => ({ files: await unpack(name, bytes, password, cards) }), createIntake(db, data).pipeline)
    const questions = new CardInbox(db, imports)
    for (const [sample, from, to] of files) {
      const { id } = await imports.upload(sample.file, await sample.write(sample.cells(from, to)))
      for (const input of [{ action: 'digits', value: card }, { action: `new:${card}` }]) {
        const [question] = await questions.list()
        if (question) await questions.act(question.id, input)
      }
      expect(await db.importBatch.findUnique({ where: { id } })).toMatchObject({ status: 'completed', error: null })
    }
    const transactions = await db.transaction.findMany({ include: { postings: { orderBy: { accountId: 'asc' } } } })
    // The payments by what they move, without the texts: the formats may word them differently.
    const moved = transactions.map(({ effectiveAt, postings }) => JSON.stringify([effectiveAt, postings.filter(leg => leg.accountId.startsWith('bank:')).map(leg => [leg.accountId, String(leg.amountCents)])])).sort()
    const overlaps = (await db.importBatch.findMany()).flatMap(batch => (JSON.parse(batch.coverage!) as { overlap?: Overlap }[]).flatMap(file => file.overlap ?? []))
    return { moved, records: await db.sourceRecord.count(), open: overlaps.reduce((sum, { unmatched, unclear }) => sum + unmatched + unclear, 0) }
  }

  test('the same month in both formats is in the books once, in both orders', async () => {
    const [mine, theirs] = [await books([own]), await books([other])]
    expect(mine.open).toBe(0)
    expect(mine.moved.length).toBeGreaterThan(5)
    expect(theirs.moved).toEqual(mine.moved)
    for (const files of [[own, other], [other, own], [own, other, own]]) {
      expect(await books(...files.map(sample => [sample] as [Sample]))).toEqual(mine)
    }
  })

  test('two parts of a month in different formats make the whole month, in both orders', async () => {
    const whole = await books([own])
    for (const [first, second] of [[own, other], [other, own]]) {
      expect(await books([first, undefined, days.late], [second, days.early])).toEqual(whole)
      expect(await books([second, days.early], [first, undefined, days.late])).toEqual(whole)
      expect(await books([first, days.early, days.late], [second])).toEqual(whole)
    }
  })

  return { unpack, read, rowsOf, books }
}
