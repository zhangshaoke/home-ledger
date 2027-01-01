import { Reject } from './contract'

/** An amount in whole cents, as 1,234.56 or -1234.5. A currency beside it has to be taken off first. */
export function money(text: string) {
  const [, sign, whole, rest = ''] = /^([-+]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim()) ?? []
  if (!whole) throw new Reject('金额无法读取')
  const value = Number(BigInt(whole.replaceAll(',', '')) * 100n + BigInt(rest.padEnd(2, '0')))
  if (!Number.isSafeInteger(value)) throw new Reject('金额太大')
  return sign === '-' && value ? -value : value
}

/** The amount of a row whose money in and out stand in two columns. Exactly one of them is filled. */
export function inOut(received: string, paid: string) {
  const [a, b] = [received, paid].map(text => /^[-—]*$/.test(text.trim()) ? 0 : money(text))
  if (a < 0 || b < 0 || !a === !b) throw new Reject('收入和支出必须正好有一个')
  return a || -b
}

const parts = { YMD: [0, 1, 2], DMY: [2, 1, 0], MDY: [2, 0, 1] }
/** 2026-01-31 from 2026-01-31, 2026/1/31, 2026.01.31, 2026年1月31日 or 20260131. Other orders have to be named. */
export function day(text: string, order: keyof typeof parts = 'YMD') {
  const value = text.trim()
  const found = order === 'YMD' && /^(\d{4})(\d{2})(\d{2})$/.exec(value)?.slice(1) || value.replace(/日$/, '').split(/[-/.年月]/)
  const [year, month, date] = parts[order].map(i => found[i] ?? '')
  const iso = `${year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`
  if (found.length !== 3 || !isDay(iso)) throw new Reject('日期无法读取')
  return iso
}
export const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) && new Date(text).toISOString().slice(0, 10) === text

/** 09:05:07 from 9:05:07, 09:05 or 090507. */
export function clock(text: string) {
  const [, h, m, s = '00'] = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim()) ?? /^(\d{2})(\d{2})(\d{2})$/.exec(text.trim()) ?? []
  if (!h || +h > 23 || +m > 59 || +s > 59) throw new Reject('时间无法读取')
  return `${h.padStart(2, '0')}:${m}:${s}`
}

/** Day and time of one cell. Midnight is how a workbook writes a day without a time. */
export function moment(text: string, order: keyof typeof parts = 'YMD') {
  const [date, time] = text.trim().split(/[\sT]+/)
  return { date: day(date, order), ...(time && time !== '00:00:00' && { time: clock(time) }) }
}

const currencies: Record<string, string> = {
  人民币: 'CNY', 人民币元: 'CNY', RMB: 'CNY', 美元: 'USD', 港币: 'HKD', 港元: 'HKD', 欧元: 'EUR', 日元: 'JPY', 英镑: 'GBP',
  澳元: 'AUD', 澳大利亚元: 'AUD', 加元: 'CAD', 加拿大元: 'CAD', 新加坡元: 'SGD', 瑞士法郎: 'CHF', 新西兰元: 'NZD', 韩元: 'KRW', 泰铢: 'THB', 澳门元: 'MOP',
}
const codes = new Set(Object.values(currencies))
/** The code of a currency. An unknown one is an error, never yuan. */
export function currency(text: string) {
  const name = text.trim().toUpperCase()
  const code = codes.has(name) ? name : currencies[name]
  if (!code) throw new Reject('币种无法识别')
  return code
}

/** The last four digits of a card or account number, which can be masked. */
export function lastFour(text: string) {
  const digits = /(?:^|[\d*xX\s-])(\d{4})$/.exec(text.trim())?.[1]
  if (!digits) throw new Reject('卡号无法读取')
  return digits
}

/** Account numbers in a text, down to their last four digits. */
export const maskNumbers = (text: string) => text.replace(/\d[\d*]{2,}\*+(\d{4})/g, '****$1')
  .replace(/\d(?:[ -]?\d){7,}/g, digits => '****' + digits.slice(-4))

export const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
