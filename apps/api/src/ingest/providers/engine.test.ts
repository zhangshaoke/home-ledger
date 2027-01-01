import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import { IntakeError, type Statement } from '../parser'
import { debitPdf, holder, pdf } from '../parsers/cmb-debit.test-helper'
import type { Parsed, Provider, Role, Row, Table } from './contract'
import { find, needsCard, read } from './engine'
import { mailDoc, readMail } from './mail'
import { tableProvider } from './table'
import { clock, currency, day, inOut, lastFour, maskNumbers, moment, money } from './values'

const entry = (line: number, date: string, cents: number, more: Partial<Row> = {}): Row =>
  ({ line, date, cents, currency: 'CNY', account: '1234', text: { type: '消费', party: '示例', note: '' }, ...more })
const fake = (parsed: Partial<Parsed>, more: Partial<Provider> = {}): Provider => ({
  id: 'x-debit-a', code: 'x', bank: '示例银行', product: 'debit', kind: 'table', proves: [], detect: () => true, identity: () => [], role: () => 'purchase',
  parse: () => ({ rows: [], excluded: [], frame: [], ...parsed }), ...more,
})
const table = (lines: number): Table => ({ kind: 'table', rows: Array.from({ length: lines }, () => ['a']) })
const result = (parsed: Partial<Parsed>, more: Partial<Provider> = {}): Statement | string => {
  const lines = (parsed.rows?.length ?? 0) + (parsed.excluded?.length ?? 0) + (parsed.frame?.length ?? 0)
  try {
    return read(fake(parsed, more), table(lines))
  } catch (error) {
    if (error instanceof IntakeError) return error.message
    throw error
  }
}

describe('choosing a provider', () => {
  const [a, b, mail] = [fake({}, { id: 'a' }), fake({}, { id: 'b' }), fake({}, { id: 'c', kind: 'mail' })]
  test('takes the only one', () => {
    expect(find(table(1), [a, mail])).toBe(a)
    expect(find(table(1), [fake({}, { detect: () => false }), mail])).toBeUndefined()
  })
  test('imports nothing when two know the file', () => { expect(() => find(table(1), [a, b])).toThrow('a、b') })
  test('refuses what cannot be booked yet', () => {
    for (const product of ['wallet', 'broker', 'exchange'] as const) expect(result({ rows: [entry(1, '2026-01-01', 1)] }, { product })).toBe('暂不支持这类账单')
  })

  test('a row of a shop says how it was paid and has no account, and no other row does', () => {
    const row = entry(1, '2026-01-01', -1)
    const wrong = '第 1 行：付款方式无法读取'
    expect(result({ rows: [{ ...row, account: '', paid: '示例' }] }, { product: 'shop' })).toMatchObject({ parsed: 1 })
    expect(result({ rows: [{ ...row, account: '' }] }, { product: 'shop' })).toBe(wrong)
    expect(result({ rows: [{ ...row, account: '1234', paid: '示例' }] }, { product: 'shop' })).toBe(wrong)
    for (const more of [{ paid: '示例' }, { order: '1' }, { refunded: 1 }]) expect(result({ rows: [{ ...row, ...more }] })).toBe(wrong)
  })
})

describe('checks', () => {
  const rows = [entry(1, '2026-01-01', 500, { balance: 1500 }), entry(2, '2026-01-02', -200, { balance: 1300 }), entry(3, '2026-01-02', -300, { balance: 1000 })]
  const broken = (i: number, more: Partial<Row>) => rows.map((row, at) => at === i ? { ...row, ...more } : row)

  test('every line is read exactly once', () => {
    expect(result({ rows })).toMatchObject({ parsed: 3 })
    expect(result({ rows: [] , frame: [1] })).toBe('账单里没有流水')
    expect(result({ rows, frame: [2] })).toBe('第 2 行被读了两次')
    expect(result({ rows, excluded: [{ line: 5, reason: '' }] })).toBe('第 4 行没有读懂')
    expect(result({ rows: broken(1, { line: 0 }) })).toBe('第 0 行被读了两次')
  })
  test('rows have real days, amounts and accounts', () => {
    for (const more of [{ date: '2026-02-30' }, { date: '2026-1-2' }, { postedAt: '' }, { time: '24:00:00' }, { cents: 0 }, { cents: 1.5 }, { cents: NaN }, { balance: 0.5 },
      { account: '12345' }, { peer: '1' }, { currency: 'USD' }, { currency: 'HKD' }]) expect([more, result({ rows: broken(1, more) })]).toEqual([more, expect.stringMatching(/^第 2 行：/)])
    expect(result({ rows: [entry(1, '2026-01-01', -1, { currency: 'USD' })] }, { product: 'credit' })).toMatchObject({ parsed: 1 })
  })
  test('the card that the owner named is for the rows without a number only, and part of their identity', () => {
    const silent = (card?: string) => read(fake({ rows: [entry(1, '2026-01-01', 1, { account: '' }), entry(2, '2026-01-02', 2)] }), table(2), card)
    expect(needsCard(silent())).toBe(true)
    expect(needsCard(silent('5678'))).toBe(false)
    expect(silent('5678').rows.map(row => row.method)).toEqual(['5678', '1234'])
    expect(silent('5678').rows[0].providerId).toBe((result({ rows: [entry(1, '2026-01-01', 1, { account: '5678' })] }) as Statement).rows[0].providerId)
    expect(() => silent('56789')).toThrow('卡号无法读取')
  })
  test('days are inside the printed period', () => {
    const period = { from: '2026-01-01', to: '2026-01-02' }
    expect(result({ rows, period })).toMatchObject({ exportedAt: '2026-01-02' })
    expect(result({ rows, period: { from: '2026-01-02', to: '2026-01-02' } })).toMatch(/^第 1 行：日期不在/)
    expect(result({ rows, period: { from: '2026-01-01', to: '2026-01-01' } })).toMatch(/^第 2 行：日期不在/)
    expect(result({ rows, period: { from: '2026-01-03', to: '2026-01-02' } })).toMatch('起止日期')
    expect(result({ rows, exportedAt: 'today' })).toMatch('导出日期')
    // A bill prints payments that are older than its period. It counts the day of the booking.
    expect(result({ rows: [entry(1, '2025-12-30', -1, { postedAt: '2026-01-01' })], period }, { product: 'credit' })).toMatchObject({ parsed: 1 })
    expect(result({ rows: [entry(1, '2025-12-30', -1)], period }, { product: 'credit' })).toMatchObject({ parsed: 1 })
  })
  test('balances continue, oldest or newest first', () => {
    const reversed = [...rows].reverse().map((row, i) => ({ ...row, line: i + 1 }))
    const [forward, backward] = [result({ rows }, { proves: ['balance'] }), result({ rows: reversed }, { proves: ['balance'] })] as Statement[]
    expect(backward.rows.map(row => row.balance)).toEqual([1500, 1300, 1000])
    expect(backward.rows.map(row => row.providerId)).toEqual(forward.rows.map(row => row.providerId))
    expect(result({ rows: broken(1, { balance: 1301 }) }, { proves: ['balance'] })).toMatch(/^第 [23] 行：余额/)
    expect(result({ rows: broken(1, { cents: 200 }) })).toMatch(/^第 [23] 行：余额/)
    expect(result({ rows: broken(1, { balance: undefined }) })).toBe('第 2 行：没有余额')
    expect(result({ rows: rows.map(row => ({ ...row, balance: undefined })) }, { proves: ['balance'] })).toBe('第 1 行：没有余额')
  })
  test('two accounts in one file have balances of their own', () => {
    const two = rows.flatMap((row, i) => [{ ...row, line: i * 2 + 1 }, { ...row, line: i * 2 + 2, account: '5678', balance: row.balance! + 7 }])
    expect(result({ rows: two }, { proves: ['balance'] })).toMatchObject({ parsed: 6, provider: { spans: [{ account: '1234' }, { account: '5678' }] } })
    expect(result({ rows: two }, { proves: ['balance'] })).not.toHaveProperty('balances')
  })
  test('an account in another currency needs a provider that declares it', () => {
    const one = (currency: string, more: Partial<Provider> = {}) => result({ rows: [entry(1, '2026-01-01', -1, { currency })] }, more)
    for (const more of [{}, { currencies: ['USD'] }, { product: 'credit' }, { product: 'credit', currencies: ['CAD'] }] as Partial<Provider>[]) expect(one('HKD', more)).toBe('第 1 行：暂不支持这种币种的账户')
    for (const product of ['debit', 'credit'] as const) expect(one('HKD', { product, currencies: ['HKD'] })).toMatchObject({ rows: [{ card: { currency: 'HKD' } }] })
    expect(one('USD')).toBe('第 1 行：暂不支持这种币种的账户')
    for (const currency of ['CNY', 'USD']) expect(one(currency, { product: 'credit', currencies: ['HKD'] })).toMatchObject({ parsed: 1 })
  })
  test('two currencies under one card have rows, days and balances of their own', () => {
    const two = rows.flatMap((row, i) => [{ ...row, line: i * 2 + 1 }, { ...row, line: i * 2 + 2, currency: 'HKD', balance: row.balance! + 7 }])
    const parsed = { rows: two, period: { from: '2026-01-01', to: '2026-01-02' }, exportedAt: '2026-01-03' }
    const more: Partial<Provider> = { proves: ['balance'], currencies: ['HKD'] }
    const both = result(parsed, more) as Statement
    expect(both.provider!.spans.map(span => [span.account, span.currency])).toEqual([['1234', 'CNY'], ['1234', 'HKD']])
    // The yuan account says the same as a file with it alone, and keeps the ids of its rows.
    const alone = result({ ...parsed, rows }, { proves: ['balance'] }) as Statement
    expect([both.balances, both.rows.filter(row => row.card!.currency === 'CNY').map(row => row.providerId)]).toEqual([alone.balances, alone.rows.map(row => row.providerId)])
    expect(alone).not.toHaveProperty('foreignBalances')
    expect(both.foreignBalances).toEqual([{ ...alone.balances, currency: 'HKD', opening: 1007, closing: alone.balances!.closing.map(day => ({ ...day, cents: day.cents + 7 })) }])
    // Each account has to continue by itself.
    expect(result({ ...parsed, rows: two.map(row => row.line === 4 ? { ...row, balance: row.balance! - 7 } : row) }, more)).toMatch('余额和上一笔对不上')
  })
  test('totals are equal in both directions and for every currency', () => {
    const totals = [{ currency: 'CNY', in: 500, out: 500 }]
    expect(result({ rows, totals }, { proves: ['totals'] })).toMatchObject({ parsed: 3 })
    expect(result({ rows }, { proves: ['totals'] })).toMatch('没有找到合计')
    for (const wrong of [[{ currency: 'CNY', in: 501, out: 500 }], [{ currency: 'CNY', in: 500, out: 499 }], [{ currency: 'USD', in: 500, out: 500 }], [...totals, ...totals],
      [...totals, { currency: 'USD', in: 1, out: 0 }]]) expect(result({ rows, totals: wrong })).toMatch('合计')
  })
  test('a currency without a total rejects the file', () => {
    const more = [...rows, entry(4, '2026-01-02', -5, { currency: 'USD' })].map(row => ({ ...row, balance: undefined }))
    expect(result({ rows: more, totals: [{ currency: 'CNY', in: 500, out: 500 }] }, { product: 'credit' })).toMatch('币种对不上')
    expect(result({ rows: more, totals: [{ currency: 'CNY', in: 500, out: 500 }, { currency: 'USD', in: 0, out: 5 }] }, { product: 'credit' })).toMatchObject({ parsed: 4 })
  })
  test('the printed number of rows counts the excluded ones', () => {
    expect(result({ rows, excluded: [{ line: 4, reason: '示例' }], count: 4 }, { proves: ['count'] })).toMatchObject({ parsed: 3, skipped: 1 })
    expect(result({ rows, count: 4 })).toMatch('笔数')
    expect(result({ rows }, { proves: ['count'] })).toMatch('总笔数')
  })
  test('only complete days give a balance for the books', () => {
    const own = (parsed: Partial<Parsed>) => (result({ rows, ...parsed }, { proves: ['balance'] }) as Statement).balances
    // The first and the last day may have more rows than the file.
    expect(own({})).toBeUndefined()
    const period = { from: '2026-01-01', to: '2026-01-02' }
    expect(own({ period, exportedAt: '2026-01-02' })).toEqual({ last4: '1234', from: '2026-01-01', to: '2026-01-02', opening: 1000, closing: [{ date: '2026-01-01', cents: 1500 }] })
    expect(own({ period, exportedAt: '2026-01-03' })?.closing).toHaveLength(3)
  })
})

describe('rows', () => {
  const one = (more: Partial<Row>, provider: Partial<Provider> = {}, parsed: Partial<Parsed> = {}) => (result({ rows: [entry(1, '2026-01-01', -100, more)], ...parsed }, provider) as Statement).rows[0]
  test('a role that contradicts the direction is unknown', () => {
    const role = (role: Role, cents: number, product: 'debit' | 'credit' = 'debit') => one({ cents }, { role: () => role, product }).role
    expect(['salary', 'interest', 'refund', 'reward', 'housing-fund'].map(name => role(name as Role, -1))).toEqual(Array(5).fill('unknown'))
    expect(['purchase', 'fee', 'loan', 'insurance', 'card-repayment', 'other-repayment'].map(name => role(name as Role, 1))).toEqual(Array(6).fill('unknown'))
    expect([role('card-repayment', 1, 'credit'), role('card-repayment', -1, 'credit'), role('card-repayment', -1)]).toEqual(['card-repayment', 'unknown', 'card-repayment'])
  })
  test('the holder and long numbers are not stored', () => {
    const row = one({ text: { type: '转账', party: '测试 甲', note: '测试甲 6225 0000 1111 2222' } }, {}, { holder: '测试甲' })
    expect(row).toMatchObject({ counterparty: '本人', description: '转账 本人 ****2222' })
    expect(JSON.stringify(row)).not.toMatch('测试甲')
  })
  test('a row that may name a person is marked, and where it stands is not part of its identity', () => {
    for (const role of ['person', 'own-transfer', 'loan', 'unknown'] as const) expect(one({}, { role: () => role }).private).toBe(true)
    expect(one({}).private).toBe(false)
    const identity: Partial<Provider> = { identity: ({ text }) => [text.party] }
    const id = (more: Partial<Row>, provider = identity) => one(more, provider).providerId
    expect(id({}, { ...identity, id: 'x-debit-b' })).toBe(id({}))
    expect(id({ text: { type: '别的', party: ' 示 例', note: '别的' } })).toBe(id({}))
    const byNumber: Partial<Provider> = { identity: ({ number }) => [number] }
    expect(id({ number: '1' }, byNumber)).not.toBe(id({ number: '2' }, byNumber))
    expect(JSON.stringify(one({ number: 'synthetic-7' }, byNumber))).not.toContain('synthetic-7')
    for (const more of [{ cents: -101 }, { date: '2026-01-02' }, { account: '5678' }, { text: { type: '', party: '别的', note: '' } }]) expect(id(more)).not.toBe(id({}))
  })
  test('equal rows are counted', () => {
    const { rows } = result({ rows: [1, 2, 3].map(line => entry(line, '2026-01-01', -100)) }) as Statement
    expect(new Set(rows.map(row => row.providerId)).size).toBe(3)
  })
})

describe('tables', () => {
  const provider = tableProvider({
    id: 'x-debit-t', code: 'x', bank: '示例银行', product: 'debit', proves: ['totals'], columns: ['日期', '金额'], optional: ['备注'], title: /示例银行/,
    row: (cell, _, line) => cell('日期') === '汇总' ? '示例' : entry(line, day(cell('日期')), money(cell('金额')), { text: { type: cell('备注'), party: '', note: '' } }),
    footer: cell => cell('日期') === '合计' && { currency: 'CNY', in: money(cell('金额')), out: 0 },
    identity: () => [], role: () => 'unknown',
  })
  const title = ['示例银行']
  const doc = (...rows: string[][]): Table => ({ kind: 'table', rows })
  test('tells formats apart by every column and the title', () => {
    expect(provider.detect(doc(title, ['金额', '日期', '']))).toBe(true)
    expect(provider.detect(doc(title, ['日期', '金额', '备注']))).toBe(true)
    for (const header of [['日期'], ['日期', '金额', '余额'], ['日期', '金额', '金额']]) expect(provider.detect(doc(title, header))).toBe(false)
    expect(provider.detect(doc(['另一家银行'], ['日期', '金额']))).toBe(false)
    expect(provider.detect({ kind: 'pages', pages: [] })).toBe(false)
  })
  test('gives every line one place', () => {
    const { rows, skipped } = read(provider, doc(title, ['日期', '金额'], ['2026-01-01', '1.00'], [], ['汇总', ''], ['合计', '1.00'], ['', '']))
    expect([rows.length, skipped]).toEqual([1, 1])
  })
  test('names the line and the column, never the content', () => {
    const message = (...rows: string[][]) => { try { provider.parse(doc(title, ['日期', '金额'], ...rows)) } catch (error) { return (error as Error).message } }
    expect(message(['2026-01-01', '一百'])).toBe('第 3 行：金额无法读取')
    expect(message(['2026-01-01'])).toBe('第 3 行：缺少「金额」')
    expect(message(['2026-01-01', '1.00', 'x'])).toBe('第 3 行：有多出来的列')
    expect(message(['合计', '1.00'], ['2026-01-01', '1.00'])).toBe('第 4 行：合计后面还有内容')
  })
})

test('values', () => {
  expect(['1,234.56', '-0.1', '+5', '0', '12'].map(money)).toEqual([123456, -10, 500, 0, 1200])
  for (const text of ['', '1.234', '1,23.00', '¥1', '1e3', '--1', '１', '99999999999999999', '1.', '.5', '(1.00)']) expect(() => money(text)).toThrow()
  expect([inOut('1.00', ''), inOut('-', '2.00'), inOut('0.00', '3')]).toEqual([100, -200, -300])
  for (const [a, b] of [['', ''], ['1', '1'], ['-1', ''], ['0', '0']]) expect(() => inOut(a, b)).toThrow()
  expect(['2026-01-02', '20260102', '2026/1/2', '2026.01.02', '2026年1月2日'].map(text => day(text))).toEqual(Array(5).fill('2026-01-02'))
  expect([day('02/01/2026', 'DMY'), day('1/2/2026', 'MDY')]).toEqual(['2026-01-02', '2026-01-02'])
  for (const text of ['', '2026-02-29', '02/01/2026', '26-01-02', '2026-13-01', '2026-01-02 10:00:00', '46024']) expect(() => day(text)).toThrow()
  expect(moment('2026-01-02 9:05:07')).toEqual({ date: '2026-01-02', time: '09:05:07' })
  // A workbook writes a day without a time like this.
  expect([moment('2026-01-02 00:00:00'), moment('20260102')]).toEqual([{ date: '2026-01-02' }, { date: '2026-01-02' }])
  expect([clock('9:05'), clock('090507')]).toEqual(['09:05:00', '09:05:07'])
  for (const text of ['25:00', '10:60', '1', '']) expect(() => clock(text)).toThrow()
  expect([currency('人民币'), currency('usd'), currency(' 港币 ')]).toEqual(['CNY', 'USD', 'HKD'])
  for (const text of ['', '元', 'XYZ']) expect(() => currency(text)).toThrow()
  expect(['1234****9876', '卡号: 6225000011119876', '9876', '尾号 9876'].map(lastFour)).toEqual(Array(4).fill('9876'))
  for (const text of ['', '987', '****', 'x']) expect(() => lastFour(text)).toThrow()
  expect(maskNumbers('a 6225 0000 1111 2222 b 1234567')).toBe('a ****2222 b 1234567')
})

describe('mails and PDFs', () => {
  const html = '<style>td{}</style><table><tr><td>示例&nbsp;银行<table><tr><td>日期</td><td>金额</td></tr><tr><td>2026-01-02</td><td>-3.00<br></td></tr></table></td></tr></table>'
  const mail = (body: string) => Buffer.from(`Subject: bill\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${body}`)
  const open = (bytes: Buffer, list: Provider[]) => readMail('a.eml', bytes, { remaining: 1e6, entries: 0 }, undefined, list)
  const provider = tableProvider({
    id: 'x-credit-mail', code: 'x', bank: '示例银行', product: 'credit', kind: 'mail', proves: [], columns: ['日期', '金额'], title: /示例 银行/,
    row: (cell, _, line) => entry(line, day(cell('日期')), money(cell('金额'))), identity: () => [], role: () => 'purchase',
  })

  test('the tables inside a table have rows of their own', () => {
    expect(mailDoc('bill', html)).toEqual({ kind: 'mail', subject: 'bill', text: '示例 银行\n日期\n金额\n2026-01-02\n-3.00', rows: [['日期', '金额'], ['2026-01-02', '-3.00'], ['示例 银行']] })
  })
  test('a mail is read by the folder that knows it, and any other one by the older importers', async () => {
    const own = { ...provider, parse: (doc: Parameters<Provider['parse']>[0]) => provider.parse({ ...doc, rows: (doc as Table).rows.slice(0, 2) } as never) }
    await expect(open(mail(html), [provider])).rejects.toThrow('第 3 行')
    await expect(open(mail(html.replace('示例&nbsp;银行', '')), [provider])).rejects.toThrow('Unrecognized CMB statement')
    expect(await open(mail(html.replace('示例&nbsp;银行', '招商银行2026年1月')), [provider])).toMatchObject({ source: 'cmb_credit', exportedAt: '2026-01-31' })
    expect(own.parse(mailDoc('', html)).rows).toHaveLength(1)
    await expect(open(Buffer.from('broken'), [provider])).rejects.toThrow('Invalid mail headers')
    await expect(open(mail(html), [])).rejects.toThrow('Unrecognized CMB statement')
  })
  // Jest cannot load the reader for PDFs, so the built code runs in a thread of Node.
  test('a PDF goes to the importers of 招商银行 and 广发银行 first, then to the folders', async () => {
    const files = [debitPdf([{ date: '2026-01-02', cents: -100, summary: '转账汇款', party: holder }], { opening: 1000 }),
      pdf([[[50, 700, '别的银行']]]), pdf([[[50, 700, '示例银行']]], undefined, ['50 690 400 0.5 re f\n'])]
    const worker = new Worker(`
      const { parentPort, workerData: { dist, files } } = require('node:worker_threads')
      const { parseDebitPdf } = require(dist + '/parsers/debit-pdf.js')
      const { providers } = require(dist + '/providers/index.js')
      const seen = []
      providers.push({ id: 'x-debit-pdf', code: 'x', product: 'debit', kind: 'pages', proves: [], identity: () => [], role: () => 'purchase',
        detect: ({ pages: [{ items, lines }] }) => { seen.push(items[0].text + lines.length); return items[0].text === '示例银行' },
        parse: () => ({ rows: [{ line: 1, date: '2026-01-02', cents: -1, currency: 'CNY', account: '1234', text: { type: '', party: '', note: '' } }], excluded: [], frame: [] }) })
      ;(async () => {
        const results = []
        for (const bytes of files) results.push(await parseDebitPdf(Buffer.from(bytes)).then(item => item.source, error => error.message))
        parentPort.postMessage({ results, seen })
      })()
    `, { eval: true, workerData: { dist: resolve('dist/ingest'), files } })
    const { results, seen } = await new Promise<{ results: string[]; seen: string[] }>((done, fail) => worker.once('message', done).once('error', fail))
    await worker.terminate()
    expect(results).toEqual(['cmb_debit', expect.stringContaining('暂不支持这种 PDF'), 'x_debit'])
    expect(seen).toEqual(['别的银行0', '示例银行1'])
  })
})
