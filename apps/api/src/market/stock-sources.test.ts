import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { marketPrices } from './stock-sources'

const request = { code: '600036', type: 'stock', from: '2026-12-15', to: '2026-12-21' }
const row = (date: string) => [date, '41.00', '42.11', '43.00', '40.00', '1000.000']
const quote = (symbol = 'sh600036', data: Record<string, unknown> = { day: [row('2026-12-16')] }) => JSON.stringify({ code: 0, data: { [symbol]: data } })

async function localProviders(
  check: (url: URL, response: ServerResponse) => void,
  test: (startRun: ReturnType<typeof marketPrices>, calls: URL[]) => Promise<void>,
  timeout = 1_000,
) {
  const calls: URL[] = []
  const server = createServer((req, res) => check(new URL(req.url!, 'http://127.0.0.1'), res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const { port } = server.address() as { port: number }
    const fetcher: typeof fetch = (input, init) => {
      const publicUrl = new URL(String(input))
      calls.push(publicUrl)
      return fetch('http://127.0.0.1:' + port + '/' + publicUrl.hostname + publicUrl.pathname + publicUrl.search, init)
    }
    await test(marketPrices(fetcher, 0, timeout), calls)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(done => server.close(() => done()))
  }
}

const east = (url: URL) => url.pathname.includes('push2his.eastmoney.com')

it.each(['network', 'timeout', '403', '429', '503', 'empty'] as const)('uses Tencent after Eastmoney %s failure', async failure => {
  await localProviders((url, res) => {
    if (!east(url)) { res.end(quote()); return }
    if (failure === 'network') res.destroy()
    else if (failure !== 'timeout') {
      res.statusCode = failure === 'empty' ? 200 : Number(failure)
      res.end(failure === 'empty' ? ' \n ' : '')
    }
  }, async (startRun, calls) => {
    const first = startRun()
    expect(await first.history(request)).toEqual([{ date: '2026-12-16', price: 421100n }])
    const secondRequest = { ...request, code: '600037' }
    await expect(first.history(secondRequest)).rejects.toMatchObject({ reason: 'wrong_code' })
    expect(calls.filter(url => url.hostname.startsWith('push2his'))).toHaveLength(
      failure === 'network' || failure === 'timeout' ? 1 : 2)
    await startRun().history(request)
    expect(calls.at(-2)?.hostname).toBe('push2his.eastmoney.com')
  }, failure === 'timeout' ? 100 : 1000)
})

it.each([
  ['malformed', '{}', 'changed_format'],
  ['suspicious identity', JSON.stringify({ rc: 0, data: { code: '600037', market: 1, klines: [] } }), 'wrong_code'],
  ['oversized', 'x'.repeat(4 * 1024 * 1024 + 1), 'oversized_body'],
])('keeps Eastmoney %s as a validation error', async (_, body, reason) => {
  await localProviders((_, res) => res.end(body), async (startRun, calls) => {
    await expect(startRun().history(request)).rejects.toMatchObject({ reason })
    expect(calls).toHaveLength(1)
  })
})

it.each([
  ['wrong symbol', quote('sh600037'), 'wrong_code'],
  ['contradictory quote identity', quote('sh600036', { day: [row('2026-12-16')], qt: { sh600036: ['1', 'x', '600037'] } }), 'wrong_code'],
  ['adjusted', quote('sh600036', { qfqday: [row('2026-12-16')] }), 'changed_format'],
  ['weekend', quote('sh600036', { day: [row('2026-12-19')] }), 'wrong_date'],
  ['out of range', quote('sh600036', { day: [row('2026-12-22')] }), 'wrong_date'],
  ['oversized', ' '.repeat(4 * 1024 * 1024 + 1), 'oversized_body'],
])('rejects Tencent %s', async (_, body, reason) => {
  await localProviders((url, res) => {
    if (east(url)) res.statusCode = 503
    res.end(east(url) ? '' : body)
  }, async startRun => {
    await expect(startRun().history(request)).rejects.toMatchObject({ reason })
  })
})

it('reads ShenZhen history in consecutive bounded pages and keeps the first opening year', async () => {
  await localProviders((url, res) => {
    if (east(url)) { res.destroy(); return }
    const [symbol, period, start, end, count, adjustment] = url.searchParams.get('param')!.split(',')
    expect([symbol, period, count, adjustment]).toEqual(['sz000001', 'day', '640', ''])
    const quotes = ['2020-01-03', '2021-01-04', '2022-01-05', '2023-01-03'].filter(d => start <= d && d <= end)
    res.end(quote(symbol, { day: quotes.map(date => [...row(date), { cqr: date, fh_sh: '9.4' }]) }))
  }, async (startRun, calls) => {
    const quotes = await startRun().history({ ...request, code: '000001', from: '2020-01-01', to: '2023-03-01' })
    expect(quotes.map(quote => quote.date)).toEqual(['2020-01-03', '2021-01-04', '2022-01-05', '2023-01-03'])
    expect(calls).toHaveLength(5)
  })
})

it('keeps Beijing on Eastmoney and refuses to follow a Tencent redirect', async () => {
  await localProviders((url, res) => {
    if (east(url)) res.statusCode = 503
    else { res.statusCode = 302; res.setHeader('location', '/must-not-fetch') }
    res.end()
  }, async (startRun, calls) => {
    await expect(startRun().history({ ...request, code: '920001' })).rejects.toMatchObject({ reason: 'tencent_unsupported_exchange' })
    await expect(startRun().history(request)).rejects.toMatchObject({ reason: 'network_error' })
    expect(calls).toHaveLength(3)
  })
})

it('prefers a valid Eastmoney stock close and leaves funds on Eastmoney after a stock connection fails', async () => {
  let failStock = false
  await localProviders((url, res) => {
    if (east(url) && failStock) { res.destroy(); return }
    if (east(url)) {
      res.end(JSON.stringify({ rc: 0, data: { code: '600036', market: 1, klines: ['2026-12-16,41,42.01'] } }))
    } else if (url.pathname.includes('fund.eastmoney.com')) {
      res.end(`var fS_code = "000001";var fS_name = "基金";var Data_netWorthTrend = [{"x":${Date.parse('2026-12-16T00:00:00+08:00')},"y":1.25}];`)
    } else {
      res.end(quote())
    }
  }, async (startRun, calls) => {
    const run = startRun()
    expect(await run.history(request)).toEqual([{ date: '2026-12-16', price: 420100n }])
    expect(calls).toHaveLength(1)
    failStock = true
    await run.history(request)
    expect(await run.history({ ...request, code: '000001', type: 'mixed' })).toEqual([{ date: '2026-12-16', price: 12500n }])
    expect(calls.at(-1)?.hostname).toBe('fund.eastmoney.com')
  })
})
