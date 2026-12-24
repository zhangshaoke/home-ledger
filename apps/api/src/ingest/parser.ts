import ExcelJS from 'exceljs'
import { parse as parseCsv } from 'csv-parse/sync'
import iconv from 'iconv-lite'

const datePattern = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/
const blank = (value: string) => /^[/-]*$/.test(value) ? '' : value

export interface BillRow {
  providerId: string
  originalId: string
  merchantRef: string
  date: string
  type: string
  status: string
  method: string
  counterparty: string
  description: string
  direction: string
  cents: number
  fee: number
  /** daily marks a row of the daily mail, which the statement of the card has to confirm */
  card?: { currency: string; postedAt: string; originalCurrency?: string; originalCents?: number; daily?: true }
  /** may name a person, so it is never sent to the AI */
  private?: boolean
  /** last four digits of the holder's other account, when the statement prints its number */
  peer?: string
}

/** What the top of a wallet file prints about its owner. Only for logins.ts, which forgets it. */
export interface Holder { account?: string; name?: string }

export interface Statement {
  source: 'wechat' | 'alipay' | 'cmb_credit' | 'cmb_debit' | 'cgb_debit'
  exportedAt: string | null
  rows: BillRow[]
  parsed: number
  skipped: number
  rejected: number
  headerTotal: number | null
  coverageNote: string | null
  holder?: Holder
  /** the day of a daily card mail */
  day?: string
  /** what a card bill prints as owed on its closing day, by currency */
  owed?: { currency: string; cents: number }[]
  /** printed balances of one card, in signed cents. from and to are the statement period. */
  balances?: { last4: string; from: string; to: string; opening: number; closing: { date: string; cents: number }[] }
}

export class IntakeError extends Error {}
/** The file needs a password, or the given one does not open it. */
export class PasswordRequired extends Error {}

export function cents(value: string): number {
  const match = /^([¥￥])?(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) throw new IntakeError('Invalid amount or precision')
  const amount = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new IntakeError('Amount exceeds safe integer range')
  return Number(amount)
}

function timestamp(value: string) {
  if (value.length !== 19 || !datePattern.test(value)) return null
  const date = value.replace('T', ' ')
  const iso = date.replace(' ', 'T') + '.000Z'
  const parsed = new Date(iso)
  return Number.isFinite(+parsed) && parsed.toISOString() === iso ? date : null
}

const common = ['交易时间', '交易对方', '收/支']
const formats = {
  wechat: [...common, '交易类型', '商品', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号'],
  alipay: [...common, '交易分类', '商品说明', '金额', '收/付款方式', '交易状态', '交易订单号', '商家订单号'],
} as const

export function detect(rows: string[][], allowAlipay: boolean) {
  for (const [index, row] of rows.entries()) {
    for (const source of ['wechat', 'alipay'] as const) {
      if (source === 'alipay' && !allowAlipay) continue
      if (formats[source].every(column => row.includes(column))) return { source, index }
    }
  }
  if (allowAlipay && rows.some(row => row[0] === '交易号' && row.includes('交易创建时间'))) {
    throw new IntakeError('请从支付宝 App 导出交易流水证明，网页账单暂不支持')
  }
  throw new IntakeError('Unrecognized WeChat or Alipay statement header')
}

export async function parse(bytes: Buffer, format: 'csv' | 'xlsx'): Promise<Statement> {
  let rows: string[][] = []
  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(bytes).buffer)
    if (workbook.worksheets.length !== 1) throw new IntakeError('Expected one worksheet')
    workbook.worksheets[0].eachRow({ includeEmpty: true }, row => {
      const cells: string[] = []
      row.eachCell({ includeEmpty: true }, (cell, i) => {
        const value = cell.value
        cells[i - 1] = value == null ? '' : value instanceof Date
          ? value.toISOString().slice(0, 19).replace('T', ' ')
          : cell.text.trim()
      })
      rows.push(cells)
    })
  } else {
    let decoded: string
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      decoded = iconv.decode(bytes, 'gb18030')
    }
    if (decoded.includes('\0') || decoded.includes('\uFFFD')) throw new IntakeError('Invalid CSV encoding')
    rows = parseCsv(decoded, { bom: true, relax_column_count: true, relax_quotes: true, record_delimiter: ['\r\n', '\n', '\r'], max_record_size: 65536, trim: true })
  }
  rows = rows.map(row => row.map(cell => cell.trim()))
  const { source, index } = detect(rows, format === 'csv')
  const preamble = rows.slice(0, index).map(row => row.join(' ')).join('\n')
  const exportedAt = timestamp(preamble.match(/(?:导出|生成)时间[：:]\s*\[?\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/)?.[1] ?? '')
  const headerTotal = Number(preamble.match(/共\s*(\d+)\s*笔/)?.[1] ?? NaN)
  const statedRows = Number.isSafeInteger(headerTotal) ? headerTotal : null
  const header = rows[index]
  const statement: Statement = { source, exportedAt, rows: [], parsed: 0, skipped: 0, rejected: 0, headerTotal: statedRows, coverageNote: null }
  const wechat = source === 'wechat'
  const printed = (label: string) => new RegExp(`^\\s*${label}\\s*[：:]\\s*(?:\\[([^\\]\\n]*)\\]|(.*))`, 'mu').exec(preamble)?.slice(1).find(value => value?.trim())?.trim()
  const name = printed(wechat ? '微信昵称' : '姓名')
  const account = wechat ? undefined : printed('支付宝账[户号]')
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
      const type = get(wechat ? '交易类型' : '交易分类')
      const status = get(wechat ? '当前状态' : '交易状态')
      if (!type || !status) throw new IntakeError('Missing type or status')
      const providerId = get(wechat ? '交易单号' : '交易订单号')
      const remark = get('备注')
      const feeLabel = /^(?:服务费|手续费)\s*[：:]?\s*[¥￥]?\s*(\d+(?:\.\d+)?)$/.exec(remark)
      const amount = cents(get(wechat ? '金额(元)' : '金额'))
      const fee = feeLabel ? cents(feeLabel[1]) : 0
      const originalId = get('原交易单号') || get('原交易订单号') ||
        (!wechat && status === '退款成功' ? /^(\d+)_R\d+$/.exec(providerId)?.[1] ?? '' : '')
      statement.rows.push({
        date, type, status, providerId, originalId, fee, cents: amount,
        merchantRef: get(wechat ? '商户单号' : '商家订单号'),
        method: get(wechat ? '支付方式' : '收/付款方式'),
        counterparty: get('交易对方'),
        description: get(wechat ? '商品' : '商品说明'),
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
