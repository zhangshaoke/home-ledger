import { cents, IntakeError, type Statement } from '../parser'

const blank = (value: string) => /^[/-]*$/.test(value) ? '' : value

function timestamp(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value)) return null
  const date = value.replace('T', ' ')
  const iso = date.replace(' ', 'T') + '.000Z'
  const parsed = new Date(iso)
  return Number.isFinite(+parsed) && parsed.toISOString() === iso ? date : null
}

const common = ['交易时间', '交易对方', '收/支']
/** The names of the columns of one wallet. */
export interface WalletColumns {
  type: string; description: string; amount: string; method: string; status: string; id: string; merchantRef: string
}
export const headerAt = (rows: string[][], columns: WalletColumns) =>
  rows.findIndex(row => [...common, ...Object.values(columns)].every(name => row.includes(name)))

/** The rows of a file from WeChat or Alipay. A line that cannot be read is counted and named on the page. */
export function walletStatement(source: 'wechat' | 'alipay', rows: string[][], columns: WalletColumns, owner: { name: string; account?: string },
  refundOf: (status: string, id: string) => string = () => ''): Statement {
  const index = headerAt(rows, columns)
  const header = rows[index]
  const preamble = rows.slice(0, index).map(row => row.join(' ')).join('\n')
  const exportedAt = timestamp(preamble.match(/(?:导出|生成)时间[：:]\s*\[?\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/)?.[1] ?? '')
  const headerTotal = Number(preamble.match(/共\s*(\d+)\s*笔/)?.[1] ?? NaN)
  const statedRows = Number.isSafeInteger(headerTotal) ? headerTotal : null
  const statement: Statement = { source, exportedAt, rows: [], parsed: 0, skipped: 0, rejected: 0, headerTotal: statedRows, coverageNote: null }
  const printed = (label: string) => new RegExp(`^\\s*${label}\\s*[：:]\\s*(?:\\[([^\\]\\n]*)\\]|(.*))`, 'mu').exec(preamble)?.slice(1).find(value => value?.trim())?.trim()
  const name = printed(owner.name)
  const account = owner.account && printed(owner.account)
  if (name || account) statement.holder = { ...(account && { account }), ...(name && { name }) }
  for (const row of rows.slice(index + 1)) {
    if (row.every(cell => !cell || /^-+$/.test(cell))) continue
    const get = (name: string) => blank(row[header.indexOf(name)] ?? '')
    const date = timestamp(get('交易时间'))
    if (!date) {
      statement.rejected++
      continue
    }
    try {
      const type = get(columns.type)
      const status = get(columns.status)
      if (!type || !status) throw new IntakeError('Missing type or status')
      const providerId = get(columns.id)
      const feeLabel = /^(?:服务费|手续费)\s*[：:]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)$/.exec(get('备注'))
      const amount = cents(get(columns.amount))
      const fee = feeLabel ? cents(feeLabel[1]) : 0
      const originalId = get('原交易单号') || get('原交易订单号') || refundOf(status, providerId)
      // The order of these fields is part of the id of a row without a number.
      statement.rows.push({
        date, type, status, providerId, originalId, fee, cents: amount,
        merchantRef: get(columns.merchantRef),
        method: get(columns.method),
        counterparty: get('交易对方'),
        description: get(columns.description),
        direction: get('收/支'),
      })
    } catch (error) {
      if (!(error instanceof IntakeError)) throw error
      statement.rejected++
    }
  }
  statement.skipped = statement.rows.filter(row => /^(未支付|支付失败|还款失败|交易失败|未付款)$/.test(row.status)).length
  statement.parsed = statement.rows.length - statement.skipped
  const observed = statement.rows.length + statement.rejected
  if (statedRows !== null && statedRows !== observed) {
    statement.coverageNote = `Header states ${statedRows} rows, found ${observed}`
  }
  return statement
}
