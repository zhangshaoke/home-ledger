import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../../database'
import { type Cards, unpack } from '../../archive'
import { CardInbox } from '../../card-question'
import { Imports } from '../../imports'
import { createIntake } from '../../intake'
import sample from './sample.test-helper'

jest.setTimeout(60_000)

test('without a card number the upload asks which card it is, and then has the same rows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ledger-icbc-'))
  const url = 'file:' + join(root, 'ledger.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: url } })
  const db = await connect(url)
  try {
    const imports = new Imports(db, root, async (name, bytes, _password, cards?: Cards) => ({ files: await unpack(name, bytes, undefined, [], cards) }), createIntake(db, root).pipeline)
    const questions = new CardInbox(db, imports)
    const whole = sample.cells()
    const silent = [whole.filter(row => !row[0].startsWith('卡号')), whole.map(row => row[0].startsWith('卡号') ? ['卡号:'] : row)]
    expect(await imports.upload(sample.file, sample.write(silent[0]))).toMatchObject({ status: 'waiting_card' })
    expect(await db.transaction.count()).toBe(0)
    for (const input of [{ action: 'digits', value: '9876' }, { action: 'new:9876' }]) await questions.act((await questions.list())[0].id, input)
    expect(await questions.list()).toEqual([])
    const ids = async () => (await db.sourceRecord.findMany({ orderBy: { id: 'asc' } })).map(record => record.id)
    const booked = await ids()
    expect(booked.length).toBe(14)
    // The file with the printed number, and one more without it, add nothing.
    expect(await imports.upload(sample.file, sample.write(whole))).toMatchObject({ status: 'completed', error: null })
    expect(await imports.upload(sample.file, sample.write(silent[1]))).toMatchObject({ status: 'waiting_card' })
    await questions.act((await questions.list())[0].id, { action: 'card:9876' })
    expect(await ids()).toEqual(booked)
    expect(await db.transaction.count()).toBe(14)
  } finally {
    await db.$disconnect()
    await rm(root, { recursive: true, force: true })
  }
})
