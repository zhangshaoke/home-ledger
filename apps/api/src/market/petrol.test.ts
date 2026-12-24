import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../database'
import type { PrismaClient } from '../generated/client'
import { migrate } from '../migrate'
import { SettingsService } from '../modules/settings/settings.module'
import { createPetrolJob } from './petrol'

let root: string
let db: PrismaClient
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-petrol-'))
  migrate(join(root, 'ledger.db'))
  db = await connect('file:' + join(root, 'ledger.db'))
})
afterEach(async () => {
  await db.$disconnect()
  await rm(root, { recursive: true, force: true })
})

const now = new Date('2026-12-01T01:00:00Z')
const row = (values: Record<string, unknown> = {}) => ({ DIM_DATE: '2026-11-27 00:00:00', CITYNAME: '浙江', V0: 7.5, V92: 7.9, V95: 8.4, ZDE92: -.3, ZDE95: -.32, ...values })
const answer = (...rows: unknown[]) => JSON.stringify({ success: true, result: { pages: 1, data: rows } })

/** One run against a local server. */
async function run(reply: (response: ServerResponse) => void, province: string | null = '浙江') {
  const logs: string[] = []
  const calls: { url: string; method?: string; body?: unknown }[] = []
  const server = createServer((_, response) => reply(response)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const job = createPetrolJob(db, (input, init) => {
    calls.push({ url: String(input), method: init?.method, body: init?.body })
    return fetch(`http://127.0.0.1:${port}/`, init)
  }, () => now, province, reason => logs.push(reason), 200)!
  try {
    const missing = await job.missing()
    await job.run()
    return { logs, calls, missing }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
const send = (body: string) => (response: ServerResponse) => { response.setHeader('content-type', 'text/plain;charset=UTF-8').end(body) }

it('keeps the newest price of the province and asks for all of them', async () => {
  const { logs, calls, missing } = await run(send(answer(row({ CITYNAME: '海南', V92: 9.1 }), row({ DIM_DATE: '2026-11-13 00:00:00', V92: 8.2 }), row())))
  expect([logs, missing]).toEqual([[], true])
  expect(await db.petrolPrice.findMany()).toEqual([{ province: '浙江', validFrom: '2026-11-27', price92: 7.9, price95: 8.4, change92: -.3, change95: -.32, fetchedAt: now }])
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ method: undefined, body: undefined })
  expect(decodeURIComponent(calls[0].url)).not.toMatch(/浙江|zhejiang/i)
})

it.each([
  ['a missing province', send(answer(row({ CITYNAME: '海南' }))), 'missing_province'],
  ['a price of 0.79', send(answer(row({ V92: .79 }))), 'implausible_value'],
  ['a price of 84', send(answer(row({ V95: 84 }))), 'implausible_value'],
  ['a price as text', send(answer(row({ V95: '8.4' }))), 'implausible_value'],
  ['a day in the future', send(answer(row({ DIM_DATE: '2026-12-02 00:00:00' }))), 'wrong_date'],
  ['HTML', send('<html><body>验证</body></html>'), 'changed_format'],
  ['no list', send(JSON.stringify({ success: false, result: null })), 'changed_format'],
  ['an error of the server', (response: ServerResponse) => { response.writeHead(503).end() }, 'http_error'],
  ['a timeout', () => {}, 'timeout'],
  ['too much text', send(' '.repeat(4 * 1024 * 1024 + 1)), 'oversized_body'],
])('keeps the last good price after %s', async (_, reply, reason) => {
  await run(send(answer(row())))
  const before = await db.petrolPrice.findMany()
  const { logs, missing } = await run(reply)
  expect([logs, missing]).toEqual([[reason], false])
  expect(await db.petrolPrice.findMany()).toEqual(before)
})

it('takes the province chosen on the page, and fetches nothing without one', async () => {
  const off = await run(send(answer(row())), null)
  expect([off.missing, off.calls, off.logs]).toEqual([false, [], []])
  const settings = new SettingsService(db, {})
  await settings.patch({ province: '海南' })
  const found = await run(send(answer(row(), row({ CITYNAME: '海南', V92: 9.1 }))), null)
  expect([found.missing, found.logs]).toEqual([true, []])
  expect(await db.petrolPrice.findMany()).toMatchObject([{ province: '海南', price92: 9.1 }])
})

it('tries a province without a price once, and the next one again', async () => {
  const settings = new SettingsService(db, {})
  const job = createPetrolJob(db, () => Promise.resolve(new Response('', { status: 503 })), () => now, null, () => {})!
  await settings.patch({ province: '海南' })
  expect(await job.missing()).toBe(true)
  await job.run()
  expect(await job.missing()).toBe(false)
  await settings.patch({ province: '江苏' })
  expect(await job.missing()).toBe(true)
})

it('takes another province, or none', async () => {
  await run(send(answer(row(), row({ CITYNAME: '海南', V92: 9.1 }))), '海南')
  expect(await db.petrolPrice.findMany()).toMatchObject([{ province: '海南', price92: 9.1 }])
  expect(createPetrolJob(db, fetch, () => now, 'none')).toBeNull()
})
