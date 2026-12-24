import * as z from 'zod/v4'

/** Decimals as whole millionths, so that nothing is ever rounded by floating point. */
const unit = 1_000_000n
const decimal = /^[+-]?\d{1,15}(?:\.\d{1,6})?%?$/
const absolute = (value: bigint) => value < 0n ? -value : value

const isPercent = (text: string) => text.endsWith('%')
function read(text: string) {
  const [whole, fraction = ''] = text.replace(/^[+-]|%$/g, '').split('.')
  const value = BigInt(whole) * unit + BigInt(fraction.padEnd(6, '0'))
  return text.startsWith('-') ? -value : value
}

/** Rounds half away from zero to two decimals. */
function quotient(top: bigint, bottom: bigint) {
  const [a, b] = [absolute(top) * 100n, absolute(bottom)]
  const cents = (a * 2n + b) / (b * 2n)
  return `${cents && top < 0n !== bottom < 0n ? '-' : ''}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

function exact(value: bigint) {
  const fraction = String(absolute(value) % unit).padStart(6, '0').replace(/0{1,4}$/, '')
  return `${value < 0n ? '-' : ''}${absolute(value) / unit}.${fraction}`
}

const operations = {
  sum: 'all values added', difference: 'the first value minus all others', product: 'first × second', quotient: 'first ÷ second',
  share: 'the first value as a percentage of the second', change: 'the change from the first value to the second in percent',
}
type Operation = keyof typeof operations

export const calculation = z.strictObject({
  operation: z.enum(Object.keys(operations) as [Operation, ...Operation[]]).describe(Object.entries(operations).map(([name, text]) => `${name}: ${text}`).join('. ')),
  values: z.array(z.string().regex(decimal, 'Use plain decimal text such as -1234.56')).min(2).max(60).describe('Decimal text exactly as the other functions return it, percentages with their %. Two values, or more for sum and difference.'),
})

export function calculate({ operation, values }: z.output<typeof calculation>): { result: string } | { problem: string } {
  const percents = values.filter(isPercent).length
  const scaling = operation === 'product' || operation === 'quotient'
  if (percents && percents < values.length && !scaling) return { problem: `${operation} cannot mix percentages and amounts` }
  const sign = percents ? '%' : ''
  const [first, second, ...rest] = values.map(read)
  if (operation === 'sum') return { result: exact(rest.reduce((sum, value) => sum + value, first + second)) + sign }
  if (operation === 'difference') return { result: exact(rest.reduce((left, value) => left - value, first - second)) + sign }
  if (rest.length) return { problem: `${operation} takes exactly two values` }
  const [a, b] = values.map(value => isPercent(value) ? 100n : 1n)
  if (operation === 'product') return { result: quotient(first * second, unit * unit * a * b) }
  if ((operation === 'change' ? first : second) === 0n) return { problem: 'Division by zero' }
  if (operation === 'quotient') return { result: quotient(first * b, second * a) }
  return operation === 'share' ? { result: quotient(first * 100n, second) + '%' } : { result: quotient((second - first) * 100n, absolute(first)) + '%' }
}

/** Fields with text from outside or with digits that are no figure. */
const notFigures = new Set(['merchant', 'description', 'fund', 'name', 'id', 'code', 'last4', 'account', 'from_account', 'to_account'])
const written = /([¥￥]\s*)?[-−+]?\s*([¥￥]\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(\s*[万亿])?(\s*(?:元|块|CNY|[%％]))?(?!\d|\.\d)/gu
const scales: Record<string, bigint> = { 万: 10_000n, 亿: 100_000_000n }

function* numbersIn(text: string) {
  for (const [match, before, after, digits, scale, currency] of text.matchAll(written)) {
    const plain = digits.replace(/,/g, '')
    if (!decimal.test(plain)) continue
    const factor = scales[scale?.trim() ?? ''] ?? 1n
    const decimals = plain.split('.')[1]?.length ?? 0
    const percent = /[%％]/.test(currency ?? '')
    yield { text: match.trim(), percent, value: read(plain) * factor, step: factor * unit / 10n ** BigInt(decimals), checked: Boolean(before || after || scale || currency) || decimals === 2 }
  }
}

/** Every figure an answer may use: what the functions returned and what the owner wrote. */
export class Figures {
  private readonly amounts = new Set<bigint>()
  private readonly percents = new Set<bigint>([100n * unit])

  constructor(questions: string[]) {
    for (const question of questions) for (const { value, percent } of numbersIn(question)) this.known(percent).add(value)
  }

  private known(percent: boolean) { return percent ? this.percents : this.amounts }

  add(result: unknown, key = '') {
    if (Array.isArray(result)) for (const item of result) this.add(item, key)
    else if (typeof result === 'object' && result !== null) for (const [name, value] of Object.entries(result)) this.add(value, name)
    else if (notFigures.has(key)) return
    else if (key === 'detail') for (const [, amount] of String(result).matchAll(/(\d+\.\d{2}) CNY/g)) this.amounts.add(read(amount))
    else if (decimal.test(String(result))) this.known(isPercent(String(result))).add(absolute(read(String(result))))
  }

  has(value: string) { return this.known(isPercent(value)).has(absolute(read(value))) }

  /** Amounts and percentages of the answer that are neither a known figure nor one rounded or cut to the digits shown. */
  unverified(answer: string) {
    return [...new Set([...numbersIn(answer)].filter(({ value, step, checked, percent }) => checked && ![...this.known(percent)].some(known => absolute(known - value) * 2n <= step || known > value && known - value < step))
      .map(item => item.text))]
  }
}
