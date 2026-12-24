import { isDay, shiftDay } from '../modules/investments/dates'
import {
  decode, Eastmoney, MarketFailure, readMarketBody, record, scaled, validate,
  type HistoryRequest, type PriceLog, type Quote,
} from './eastmoney'
import { weekday } from './schedule'

const fallbackReasons = new Set(['network_error', 'timeout', 'http_error', 'rate_limited', 'empty_body'])
const connectionReasons = new Set(['network_error', 'timeout'])

export function marketPrices(fetcher = fetch, spacingMs = 750, timeoutMs = 8_000) {
  const eastmoney = new Eastmoney(fetcher, spacingMs, timeoutMs)
  return () => {
    let skipEastmoneyStocks = false
    let nextTencentRequest = 0
    return {
      async history(request: HistoryRequest, log?: PriceLog): Promise<Quote[]> {
        if (request.type !== 'stock') return eastmoney.history(request, log)
        if (!skipEastmoneyStocks) {
          try {
            return await eastmoney.history(request, log, false)
          } catch (error) {
            if (!(error instanceof MarketFailure) || !fallbackReasons.has(error.reason)) throw error
            if (connectionReasons.has(error.reason)) skipEastmoneyStocks = true
          }
        }
        const { code, from, to } = request
        if (/^92\d{4}$/.test(code)) throw new MarketFailure('tencent_unsupported_exchange')
        if (!/^(60|68|00|30)\d{4}$/.test(code)) throw new MarketFailure('wrong_code')
        const symbol = (/^(60|68)/.test(code) ? 'sh' : 'sz') + code
        const quotes: Quote[] = []
        // At most 366 calendar dates per page, below even the 640-row request limit used here.
        for (let start = from; start <= to;) {
          const limit = shiftDay(start, 365)
          const end = limit < to ? limit : to
          const url = new URL('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get')
          url.searchParams.set('param', [symbol, 'day', start, end, '640', ''].join(','))
          const pause = nextTencentRequest - Date.now()
          if (pause > 0) await new Promise(resolve => setTimeout(resolve, pause))
          try {
            const body = await readMarketBody(fetcher, url, timeoutMs)
            quotes.push(...tencentHistory(body, symbol, start, end))
          } finally {
            nextTencentRequest = Date.now() + spacingMs
          }
          if (end === to) break
          start = shiftDay(end, 1)
        }
        return validate(quotes)
      },
    }
  }
}

function tencentHistory(body: string, symbol: string, from: string, to: string): Quote[] {
  const response = record(decode(body))
  if (response.code !== 0) throw new MarketFailure('changed_format')
  const data = record(response.data)
  if (!(symbol in data) || Object.keys(data).length !== 1) throw new MarketFailure('wrong_code')
  const history = record(data[symbol])
  if ('qfqday' in history || 'hfqday' in history || !Array.isArray(history.day)) throw new MarketFailure('changed_format')
  if (history.qt !== undefined) {
    const quote = record(history.qt)[symbol]
    if (!Array.isArray(quote) || quote[2] !== symbol.slice(2)) throw new MarketFailure('wrong_code')
  }
  return validate(history.day.map(row => {
    if (!Array.isArray(row) || (row.length !== 6 && row.length !== 7) ||
      row.slice(0, 6).some(value => typeof value !== 'string')) {
      throw new MarketFailure('changed_format')
    }
    const [date, open, close, high, low, volume, event] = row
    // Unadjusted rows may carry a separate corporate-action object on the ex-date.
    if (row.length === 7) record(event)
    if (!isDay(date) || date < from || date > to || [0, 6].includes(weekday(date))) throw new MarketFailure('wrong_date')
    const price = scaled(close, true)
    const opening = scaled(open, true)
    const minimum = scaled(low, true)
    const maximum = scaled(high, true)
    if (minimum > opening || minimum > price || maximum < opening || maximum < price || !/^\d+(?:\.\d+)?$/.test(volume)) {
      throw new MarketFailure('implausible_value')
    }
    return { date, price }
  }))
}
