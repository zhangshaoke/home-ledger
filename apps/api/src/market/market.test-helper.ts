import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { weekday } from './schedule'
import { Eastmoney } from './eastmoney'
import { shiftDay } from '../modules/investments/dates'

export type FakeFund = { name: string; type: string; fee?: string; nav: (date: string) => number; dividends?: Record<string, number>; splits?: Record<string, number>; until?: string; raw?: string }

/** A local web server in the format of the public fund site. All funds are invented. */
export async function fakeMarket(first: string, last: string, holidays: string[] = []) {
  const funds = new Map<string, FakeFund>()
  const requests: string[] = []
  const state = { down: false, extraList: [] as string[][] }
  const server = createServer((request, response) => {
    requests.push(request.url!)
    if (state.down) return void response.writeHead(503).end()
    if (request.url === '/js/fundcode_search.js') {
      const list = [...[...funds].map(([code, fund]) => [code, 'X', fund.name, fund.type, 'X']), ...state.extraList]
      return void response.end('\uFEFFvar r = ' + JSON.stringify(list) + ';')
    }
    const code = /^\/pingzhongdata\/(\d{6})\.js$/.exec(request.url!)?.[1]
    const fund = funds.get(code ?? '')
    if (!fund) return void response.writeHead(404).end()
    if (fund.raw) return void response.end(fund.raw)
    const trend: unknown[] = []
    const total: unknown[] = []
    let paid = 0
    let previous = 0
    for (let date = first; date <= (fund.until ?? last); date = shiftDay(date, 1)) {
      if ([0, 6].includes(weekday(date)) && !/-(06-30|12-31)$/.test(date) || holidays.includes(date)) continue
      const x = +new Date(date + 'T00:00:00+08:00')
      const dividend = fund.dividends?.[date]
      const split = fund.splits?.[date]
      const y = fund.nav(date)
      paid += dividend ?? 0
      trend.push({ x, y, equityReturn: split && previous ? +((y * split / previous - 1) * 100).toFixed(4) : 0,
        unitMoney: dividend ? '分红：每10份派现金元' : split ? '拆分：每份基金份额折算份' : '' })
      total.push([x, +(y + paid).toFixed(4)])
      previous = y
    }
    response.end(`var ishb=false;var fS_name = "${fund.name}";var fS_code = "${code}";var fund_Rate="${fund.fee ?? '0.00'}";` +
      `var Data_netWorthTrend = ${JSON.stringify(trend)};var Data_ACWorthTrend = ${JSON.stringify(total)};`)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const fetcher: typeof fetch = (input, init) => fetch(`http://127.0.0.1:${port}${new URL(String(input)).pathname}`, init)
  return { funds, requests, state, source: new Eastmoney(fetcher, 0), close: () => { server.close(); server.closeAllConnections() } }
}
