// Written for version 1.0 of this ledger.
import { createHash } from 'node:crypto'
import { cents, IntakeError, type BillRow, type Statement } from '../../parser'
import { clean } from '../../parsers/cmb-mail'
import { realDate } from '../../parsers/debit'
import type { StoredProvider } from '../stored'

/** A mail that was passed on keeps its name. */
export const isDailySubject = (subject: string) => /^\s*(?:(?:fwd?|转发)\s*[:：]\s*)*每日信用管家\s*$/i.test(subject)
/** The name of this mail when it comes from the mailbox. No other file from there has it. */
export const dailyFile = 'cmb-daily.eml'
export const dailyLayoutError = 'Unrecognized CMB daily mail'

const heading = /(\d{4})\/(\d{2})\/(\d{2})\s*您的消费明细如下/g
const emptyDay = /(?:没有|暂无|未发生)[^\n]{0,8}(?:消费|交易)/
const line = /(\d{2}:\d{2}:\d{2})\s*([A-Z]{3}|人民币)\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)\s*尾号\s*(\d{4})\s+(\S+)\s+(\S[^\n]*)/g
/** What only a payment prints. Any of it outside the rows means that a row was not understood. */
const leftover = /\d{1,2}:\d{2}:\d{2}|(?:尾号|卡号)\s*\d{4}|(?:[A-Z]{3}|人民币|[¥￥$])\s*[-+]?[\d,]+\.\d{2}|[\d,]+\.\d{2}\s*元/
const refund = /(?:退货|退款|撤销|冲正)$/
const purchase = /^(?:.*消费|邮购|预授权完成)$/

/** Reads all rows of the mail or none of them. */
function read(html: string): Statement {
  const unknown = () => new IntakeError(dailyLayoutError)
  const text = html.replace(/<!--[\s\S]*?-->|<(script|style|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '\n')
    .split(/<(?:[^"'<>]|"[^"]*"|'[^']*')*>/).map(clean).filter(Boolean).join('\n')
  const statement: Statement = { source: 'cmb_credit', exportedAt: null, rows: [], parsed: 0, skipped: 0, rejected: 0, headerTotal: null, coverageNote: null }
  const [found, ...others] = text.matchAll(heading)
  if (!found) {
    if (emptyDay.test(text) && !/\d:\d{2}:\d{2}|尾号\s*\d{4}/.test(text)) return statement
    throw unknown()
  }
  const day = found.slice(1).join('-')
  if (others.length || !realDate(day)) throw unknown()
  statement.day = day
  const occurrences = new Map<string, number>()
  const rest = text.slice(found.index + found[0].length).replace(line, (_, time: string, code: string, value: string, card: string, type: string, merchant: string) => {
    const back = refund.test(type)
    if (!/^(?:[01]\d|2[0-3])(?::[0-5]\d){2}$/.test(time) || leftover.test(merchant) || !back && (!purchase.test(type) || value.startsWith('-'))) throw unknown()
    const amount = cents(value.replace(/[-+,]/g, ''))
    if (!amount) {
      statement.skipped++
      return ''
    }
    const currency = code === '人民币' || code === 'RMB' ? 'CNY' : code
    const identity = JSON.stringify([day, time, currency, amount, card, type, merchant])
    const occurrence = (occurrences.get(identity) ?? 0) + 1
    occurrences.set(identity, occurrence)
    const row: BillRow = {
      providerId: createHash('sha256').update(`${identity}${occurrence}`).digest('hex'), originalId: '', merchantRef: '', date: `${day} ${time}`,
      type: back ? 'refund' : 'purchase', status: 'posted', method: card, counterparty: merchant, description: merchant,
      direction: back ? '收入' : '支出', cents: amount, fee: 0, card: { currency, postedAt: day, daily: true },
    }
    statement.rows.push(row)
    return ''
  })
  if (leftover.test(rest)) throw unknown()
  statement.parsed = statement.rows.length
  return statement
}

/** The mail of every day with the card rows of the day before. */
export default {
  id: 'cmb-credit-daily', source: 'cmb_credit', bank: '招商银行', product: 'credit', name: '招行信用卡', kind: 'mail', oneBill: true,
  daily: { account: 'cmb_daily', name: '招行每日邮件' },
  mail: {
    key: 'cmbDaily', place: 4, env: 'CMB_DAILY', label: '招行「每日信用管家」', sender: 'ccsvc@message.cmbchina.com',
    bill: { in: 'daily', file: dailyFile, isSubject: isDailySubject, like: 'cmb' }, names: /每日信用管家/,
  },
  detect: ({ subject }) => isDailySubject(subject),
  read: ({ html }) => read(html),
} satisfies StoredProvider<'mail'>
