import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { cgbPdf } from './parsers/cgb-debit.test-helper'
import { debitPages, fragmented, pdf } from './parsers/cmb-debit.test-helper'
import { inOrder, joinTouching, type Item, type Segment } from './parsers/pdf'
import cgbDebit from './providers/cgb-debit-pdf/stored'
import cmbDebit from './providers/cmb-debit-pdf/stored'

/** The raw pieces and lines of a PDF, from the built reader. Jest cannot load it. */
const openBuilt = (bytes: Buffer) => new Promise<{ pages: Item[][]; lines: Segment[][] }>((done, fail) => {
  const worker = new Worker(`
    const { parentPort, workerData: { dist, bytes } } = require('node:worker_threads')
    const { openPages, readLines } = require(dist + '/parsers/pdf.js')
    const file = Buffer.from(bytes)
    openPages(file).then(async ({ pages }) => parentPort.postMessage({ pages, lines: await readLines(file) }))
  `, { eval: true, workerData: { dist: resolve('dist/ingest'), bytes } })
  worker.once('error', fail)
  worker.once('message', result => { done(result); void worker.terminate() })
})

// The same mixed orders in every run.
function mixer(seed: number) {
  const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
  const mixed = <T>(items: T[]) => items.map(item => ({ item, place: next() })).sort((a, b) => a.place - b.place).map(({ item }) => item)
  return { next, mixed }
}

const cmb = () => openBuilt(pdf(fragmented(debitPages(Array.from({ length: 9 }, (_, i) => ({
  date: `2026-03-0${i + 1}`, cents: i % 2 ? -1_250 * i : 40_000, summary: i % 3 ? '快捷支付' : ['银联在线', '消费退款'], party: i % 4 ? '示例工厂' : ['示例网络技术', '服务有限公司'],
})), { opening: 1_000_000 }))))
const cgb = () => openBuilt(cgbPdf(Array.from({ length: 9 }, (_, i) => ({
  time: `2026-03-0${i + 1} 08:15:30`, cents: i % 2 ? -1_250 * i : 40_000, summary: i % 3 ? '快捷支付' : '贷款还款', party: i % 4 ? '示例网络技术服务有限公司' : 'SAMPLE HOLDINGS LIMITED', account: '6225000011112222',
  // A note that is the same as the name of its column: the first one on the page is the name.
  note: i % 2 ? '示例附言' : '附言',
})), { period: ['2026-03-01', '2026-03-31'] }))

test.each([['CMB', cmb, cmbDebit], ['CGB', cgb, cgbDebit]] as const)('%s gives the same rows in whatever order page 1 is drawn, and leaves the order alone', async (_, make, provider) => {
  const { pages: [first, ...others], lines } = await make()
  const file = (page: Item[]) => ({ kind: 'pages' as const, pages: [page, ...others], lines: () => Promise.resolve(lines) })
  // In version 1.0 the detection sorted page 1 in place, so the importer got it like this.
  const before = JSON.stringify(await provider.read(file(inOrder(inOrder(first)))))
  expect(JSON.parse(before).rows).toHaveLength(9)
  const { mixed } = mixer(1)
  for (const drawn of [first, [...first].reverse(), ...Array.from({ length: 200 }, () => mixed(first))]) {
    const copy = structuredClone(drawn)
    expect(provider.detect(file(drawn))).toBe(true)
    expect(JSON.stringify(await provider.read(file(drawn)))).toBe(before)
    expect(drawn).toEqual(copy)
  }
})

test('sorting a page twice changes nothing, also when its lines are less than a point apart', () => {
  const { next } = mixer(2)
  for (let i = 0; i < 500; i++) {
    const items = Array.from({ length: 120 }, (_, at) => ({ text: String(at), x: Math.round(next() * 40), y: next() * 30, width: 5 }))
    const once = inOrder(items)
    expect(inOrder(once)).toEqual(once)
    expect(joinTouching(once)).toEqual(joinTouching(items))
  }
})
