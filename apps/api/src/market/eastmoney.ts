import { isDay, shanghaiDay } from '../modules/investments/dates'
import { parseScaled } from '../modules/investments/numbers'
import { weekday } from './schedule'

export type Quote = { date: string; price: bigint }
export type HistoryRequest = { code: string; type: string; from: string; to: string }
/** A dividend per share in ten-thousandths of a yuan, or a split ratio in millionths. */
export type FundEvent = { date: string; kind: 'dividend' | 'split'; value: bigint }
export type FundFacts = { quotes: Quote[]; events: FundEvent[]; purchaseFee: number }
export type ListedFund = { code: string; name: string; type: string }
export type PriceLog = (reason: string, date?: string) => void

export class MarketFailure extends Error {
  constructor(readonly reason: string, readonly retry = false) { super(reason) }
}

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new MarketFailure('changed_format')
  return value as Record<string, unknown>
}

export function decode(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    throw new MarketFailure('changed_format')
  }
}

export function scaled(value: unknown, stock: boolean): bigint {
  try {
    const price = parseScaled(value)
    if (price > 0n && price <= (stock ? 1_000_000_000n : 100_000_000n)) return price
  } catch {
    // Invalid wire values get a stable provider error.
  }
  throw new MarketFailure('implausible_value')
}

export function validate(quotes: Quote[]): Quote[] {
  if (new Set(quotes.map(item => item.date)).size !== quotes.length) throw new MarketFailure('duplicate_date')
  return quotes
}

const foreignCurrency = '美元|港[币元]|澳[币元]|欧元|英镑|日[元圆]|新加坡元|新币|加元|瑞郎|外币|USD|HKD|EUR|JPY|GBP|AUD|SGD|CAD|CHF'
const classLabel = '(?:[A-Z](?:类|份额)?|类|份额)?'
function shareClassMarker(currencies: string) {
  return new RegExp('\\((?:' + currencies + ')' + classLabel + '\\)|(?:' + currencies + ')'
    + '(?:\\(QDII(?:-LOF)?\\))?' + classLabel + '$', 'i')
}
const cnyMarker = shareClassMarker('人民币|CNY|RMB')
const foreignMarker = shareClassMarker(foreignCurrency)
const foreignMention = new RegExp(foreignCurrency, 'i')

function fundPrice(value: unknown): bigint {
  const digits = typeof value === 'string' ? value.match(/^(\d{1,8})\.(\d{5,64})$/) : null
  if (!digits) return scaled(value, false)
  const [, whole, fraction] = digits
  const denominator = 10n ** BigInt(fraction.length)
  const unit = denominator / 10_000n
  const numerator = BigInt(fraction)
  const rounded = (numerator + unit / 2n) / unit
  const distance = numerator - rounded * unit
  const price = BigInt(whole) * 10_000n + rounded
  if ((distance < 0n ? -distance : distance) * 100_000_000n < denominator && price > 0n && price <= 100_000_000n) return price
  throw new MarketFailure('implausible_value')
}

function fundHistory(body: string, request: HistoryRequest, log?: PriceLog): Quote[] {
  const code = body.match(/\bvar\s+fS_code\s*=\s*"(\d{6})"\s*;/)?.[1]
  const name = body.match(/\bvar\s+fS_name\s*=\s*"([^"\r\n]+)"\s*;/)?.[1]
  if (!code || !name) throw new MarketFailure('changed_format')
  if (code !== request.code) throw new MarketFailure('wrong_code')
  const className = name.normalize('NFKC').replace(/\s+/g, '')
  if (!cnyMarker.test(className)) {
    if (foreignMarker.test(className) || /现汇|现钞/.test(className)) throw new MarketFailure('wrong_currency')
    if (foreignMention.test(className)) throw new MarketFailure('unclear_currency')
  }
  const trend = body.match(/\bvar\s+Data_netWorthTrend\s*=\s*(\[[\s\S]*?\])\s*;/)?.[1]
  if (!trend && /\bvar\s+ishb\s*=\s*true\s*;/.test(body)) throw new MarketFailure('unit_nav_unavailable')
  if (!trend) throw new MarketFailure('changed_format')
  // Quote price literals before JSON parsing to preserve the provider's exact decimal text.
  const rows = decode(trend.replace(/("y"\s*:\s*)(-?\d+(?:\.\d+)?)(?=\s*[,}])/g, '$1"$2"'))
  if (!Array.isArray(rows)) throw new MarketFailure('changed_format')
  const quotes = new Map<string, Quote>()
  let bad = 0
  for (const raw of rows) {
    let date: string | undefined
    try {
      const row = record(raw)
      if (typeof row.x !== 'number' || !Number.isSafeInteger(row.x) || !Number.isFinite(+new Date(row.x))) {
        throw new MarketFailure('wrong_date')
      }
      date = shanghaiDay(new Date(row.x))
      if (!isDay(date)) {
        date = undefined
        throw new MarketFailure('wrong_date')
      }
      if (date < request.from || date > request.to) continue
      if (row.x !== +new Date(date + 'T00:00:00+08:00')) throw new MarketFailure('wrong_date')
      if (quotes.has(date)) throw new MarketFailure('duplicate_date')
      quotes.set(date, { date, price: fundPrice(row.y) })
    } catch (error) {
      if (!(error instanceof MarketFailure)) throw error
      bad++
      log?.(error.reason, date)
    }
  }
  if (bad > quotes.size) throw new MarketFailure('mostly_invalid_rows')
  return [...quotes.values()]
}

// The site prints neither the dividend nor the split ratio as a number. Both follow from the value series.
function fundEvents(body: string, { from, to }: HistoryRequest): FundEvent[] {
  const read = (name: string) => decode(new RegExp('\\bvar\\s+' + name + '\\s*=\\s*(\\[[\\s\\S]*?\\])\\s*;').exec(body)?.[1] ?? '[]')
  const trend = read('Data_netWorthTrend') as { x: number; y: number; equityReturn?: number; unitMoney?: string }[]
  const total = new Map(read('Data_ACWorthTrend') as [number, number | null][])
  const events: FundEvent[] = []
  for (const [index, row] of trend.entries()) {
    const previous = trend[index - 1]
    if (!row.unitMoney || !previous) continue
    const date = shanghaiDay(new Date(row.x))
    if (date < from || date > to) continue
    if (row.unitMoney.startsWith('分红')) {
      const now = total.get(row.x)
      const then = total.get(previous.x)
      if (typeof now !== 'number' || typeof then !== 'number') continue
      const value = Math.round((now - row.y - then + previous.y) * 10_000)
      if (value > 0) events.push({ date, kind: 'dividend', value: BigInt(value) })
    } else if (row.unitMoney.startsWith('拆分') && typeof row.equityReturn === 'number') {
      const value = Math.round((1 + row.equityReturn / 100) * previous.y / row.y * 1_000_000)
      if (value > 0 && Number.isSafeInteger(value)) events.push({ date, kind: 'split', value: BigInt(value) })
    }
  }
  return events
}

function purchaseFee(body: string): number {
  const text = /\bvar\s+fund_Rate\s*=\s*"([^"]*)"\s*;/.exec(body)?.[1]
  if (text === undefined || !/^(?:\d(?:\.\d{1,4})?)?$/.test(text)) throw new MarketFailure('changed_format')
  // Percent with four decimals is a count of millionths.
  return Number(parseScaled(text || '0'))
}

function exchange(code: string): number {
  if (/^(60|68)\d{4}$/.test(code)) return 1
  if (/^(00|30|92)\d{4}$/.test(code)) return 0
  throw new MarketFailure('wrong_code')
}

function stockHistory(body: string, request: HistoryRequest): Quote[] {
  const result = record(decode(body))
  if (result.rc !== 0) throw new MarketFailure('changed_format')
  if (result.data === null) return []
  const data = record(result.data)
  if (!Array.isArray(data.klines) || typeof data.code !== 'string' || typeof data.market !== 'number') {
    throw new MarketFailure('changed_format')
  }
  if (data.code !== request.code || data.market !== exchange(request.code)) throw new MarketFailure('wrong_code')
  // These market/code pairs are domestic A-shares. Reject an explicit contradictory currency.
  if (data.currency !== undefined && data.currency !== 'CNY') throw new MarketFailure('wrong_currency')
  return validate(data.klines.map(row => {
    if (typeof row !== 'string') throw new MarketFailure('changed_format')
    const columns = row.split(',')
    if (columns.length !== 3) throw new MarketFailure('changed_format')
    const [date, open, close] = columns
    if (!isDay(date) || date < request.from || date > request.to || [0, 6].includes(weekday(date))) {
      throw new MarketFailure('wrong_date')
    }
    scaled(open, true)
    return { date, price: scaled(close, true) }
  }))
}

export class Eastmoney {
  private nextRequest = 0

  constructor(
    private readonly fetcher = fetch,
    private readonly spacingMs = 750,
    private readonly timeoutMs = 8_000,
  ) {}

  async history(request: HistoryRequest, log?: PriceLog, retry = true): Promise<Quote[]> {
    if (request.type !== 'stock') return this.read(this.fundUrl(request), body => fundHistory(body, request, log), retry)
    if (!/^\d{6}$/.test(request.code)) throw new MarketFailure('wrong_code')
    const url = new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get')
    url.search = new URLSearchParams({
      secid: exchange(request.code) + '.' + request.code, klt: '101', fqt: '0',
      beg: request.from.replaceAll('-', ''), end: request.to.replaceAll('-', ''),
      fields1: 'f1,f2,f3,f4,f5,f6', fields2: 'f51,f52,f53', lmt: '20000',
    }).toString()
    return this.read(url, body => stockHistory(body, request), retry)
  }

  async fund(request: HistoryRequest, log?: PriceLog): Promise<FundFacts> {
    return this.read(this.fundUrl(request), body => ({
      quotes: fundHistory(body, request, log), events: fundEvents(body, request), purchaseFee: purchaseFee(body),
    }))
  }

  /** The whole public list, so that no fund name leaves this machine. */
  async fundList(): Promise<ListedFund[]> {
    return this.read(new URL('https://fund.eastmoney.com/js/fundcode_search.js'), body => {
      const rows = decode(/^\uFEFF?\s*var\s+r\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(body)?.[1] ?? '')
      if (!Array.isArray(rows) || !rows.length) throw new MarketFailure('changed_format')
      return rows.map(row => {
        if (!Array.isArray(row) || !/^\d{6}$/.test(row[0]) || typeof row[2] !== 'string' || typeof row[3] !== 'string') {
          throw new MarketFailure('changed_format')
        }
        return { code: row[0], name: row[2], type: row[3] }
      })
    }, true, { timeoutMs: 60_000, limit: 16 * 1024 * 1024 })
  }

  private fundUrl({ code }: HistoryRequest) {
    if (!/^\d{6}$/.test(code)) throw new MarketFailure('wrong_code')
    return new URL('https://fund.eastmoney.com/pingzhongdata/' + code + '.js')
  }

  private async read<T>(url: URL, parse: (body: string) => T, retry = true, { timeoutMs = this.timeoutMs, limit = bodyLimit } = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const pause = this.nextRequest - Date.now()
      if (pause > 0) await new Promise(resolve => setTimeout(resolve, pause))
      try {
        return parse(await readMarketBody(this.fetcher, url, timeoutMs, limit))
      } catch (error) {
        if (!(error instanceof MarketFailure) || !error.retry || !retry || attempt > 0) throw error
      } finally {
        this.nextRequest = Date.now() + this.spacingMs
      }
    }
  }
}

const bodyLimit = 4 * 1024 * 1024

export async function readMarketBody(fetcher: typeof fetch, url: URL, timeoutMs: number, limit = bodyLimit): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs)
  try {
    const response = await fetcher(url, { signal, redirect: 'error' })
    if (!response.ok) {
      await response.body?.cancel()
      throw new MarketFailure(response.status === 429 ? 'rate_limited' : 'http_error', response.status >= 500)
    }
    if (!response.body) throw new MarketFailure('empty_body')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let result = ''
    let size = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) {
          await reader.cancel()
          throw new MarketFailure('oversized_body')
        }
        result += decoder.decode(value, { stream: true })
      }
      result += decoder.decode()
    } finally {
      reader.releaseLock()
    }
    if (!result.trim()) throw new MarketFailure('empty_body')
    return result
  } catch (error) {
    if (error instanceof MarketFailure) throw error
    throw new MarketFailure(signal.aborted || (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'network_error', true)
  }
}
