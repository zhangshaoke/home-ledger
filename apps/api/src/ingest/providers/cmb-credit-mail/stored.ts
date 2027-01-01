// Written for version 1.0 of this ledger.
import { cents, IntakeError, type BillRow, type Statement } from '../../parser'
import { clean } from '../../parsers/cmb-mail'
import type { StoredProvider } from '../stored'

const oldHeader = ['', '交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地', '交易地金额']

function amount(value: string) {
  const normalized = value.normalize('NFKC').replace(/\b(?:CNY|USD|HKD|JPY|EUR|GBP|AUD|CAD|SGD|KRW)\b/gi, '')
    .replace(/[¥$€£\s]/g, '')
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(normalized)) throw new IntakeError('Invalid CMB amount')
  return (normalized.startsWith('-') ? -1 : 1) * cents(normalized.replace(/[-,]/g, ''))
}

/** What the shop charged, as far as the statement prints it readably. The row counts without it. */
function charged(text: string) {
  const value = text.normalize('NFKC').toUpperCase()
  const currency = /(?<![A-Z])[A-Z]{3}(?![A-Z])/.exec(value)?.[0]
  const number = value.replace(/\([A-Z]{2,3}\)|[A-Z]{3}|[¥$€£\s]/g, '')
  try {
    return { originalCurrency: currency, originalCents: Math.abs(amount(number)) }
  } catch {
    return { originalCurrency: currency, originalCents: undefined }
  }
}

const dated = /^(?:\d{4}|\d{2}\/\d{2})$/
function date(value: string, cutoff: string) {
  if (!dated.test(value)) throw new IntakeError('Invalid CMB date')
  const md = value.replace('/', '')
  const tail = `${md.slice(0, 2)}-${md.slice(2)}`
  const year = Number(cutoff.slice(0, 4)) - Number(tail > cutoff.slice(5))
  const iso = `${year}-${tail}`
  const parsed = new Date(iso)
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== iso) throw new IntakeError('Invalid CMB date')
  return iso
}

// Visit the leaf rows and report bands as printed. Mail markup is never served or executed.
function bands(html: string) {
  const spans: string[] = []
  const rows: { cells: string[]; header: boolean }[] = []
  const summaries: { values: string[]; named: boolean }[] = []
  let summary: typeof summaries[number] | undefined
  let row: string[] | undefined
  let cell: string | undefined
  let header = false
  let legacyHeader = false
  let legacyCurrency = 'CNY'
  const tags = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<(\/?)([\w:-]+)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>|([^<]+)/gi
  const text: string[] = []
  for (const token of html.matchAll(tags)) {
    const [, , closing, tag, raw] = token
    if (raw !== undefined) {
      const value = clean(raw)
      if (value) {
        text.push(value)
        summary?.values.push(value)
        if (value.includes('人民币账户')) legacyCurrency = 'CNY'
        if (value.includes('美元账户')) legacyCurrency = 'USD'
        if (cell !== undefined) cell += raw
      }
      continue
    }
    if (summary && /\bid\s*=\s*["']?D\d(?:rmb|usd)L(?:begBal|paymentAmt|debits|creditAmt|interest)\b/i.test(token[0])) {
      summary.named = true
    }
    switch (tag?.toLowerCase()) {
      case 'span':
        if (closing) {
          const id = spans.pop()
          if (id === 'fixband13' && summary) { summaries.push(summary); summary = undefined }
          if (id === 'loopheader2') {
            if (legacyHeader) rows.push({
              cells: legacyCurrency === 'USD' ? oldHeader.map(label => label === '人民币金额' ? '美元金额' : label) : oldHeader,
              header: true,
            })
            header = legacyHeader = false
          }
          if (id === 'loopband2') rows.push({ cells: [], header: true })
        } else {
          const id = /\bid\s*=\s*["']?([\w-]+)/i.exec(token[0])?.[1].toLowerCase() ?? ''
          spans.push(id)
          if (id === 'fixband13') summary = { values: [], named: false }
          if (id === 'loopheader2') header = true
        }
        break
      case 'img':
        if (header) legacyHeader = true
        break
      case 'tr':
        if (closing && row?.length) rows.push({ cells: row, header })
        row = closing ? undefined : []
        cell = undefined
        break
      case 'td':
      case 'th':
        if (closing && cell !== undefined) row?.push(clean(cell))
        cell = closing ? undefined : ''
        break
    }
  }
  return { rows, summaries, text: text.join(' ') }
}

function read(filename: string, subject: string, html: string): Statement {
  const { rows, summaries, text } = bands(html)
  const cycle = /\d{4}\/\d{2}\/\d{2}\s*[-–]\s*(\d{4})\/(\d{2})\/(\d{2})/.exec(text)
  const month = /(\d{4})年\s*(\d{1,2})月/.exec(text + ' ' + subject + ' ' + filename)
  let cutoff: string | null = null
  if (cycle || month) {
    const [, year, mm, day] = (cycle ?? month)!
    if (+mm < 1 || +mm > 12) throw new IntakeError('Invalid CMB statement month')
    cutoff = day ? `${year}-${mm}-${day}` : new Date(Date.UTC(+year, +mm, 0)).toISOString().slice(0, 10)
    const parsed = new Date(cutoff)
    if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== cutoff) throw new IntakeError('Invalid CMB statement close')
  }
  const statement: Statement = { source: 'cmb_credit', exportedAt: cutoff, rows: [], parsed: 0, skipped: 0, rejected: 0, headerTotal: null, coverageNote: null }
  let labels: string[] = []
  let currency = 'CNY'
  const itemized = new Set<string>()
  const totals = new Map<string, { debit: bigint; credit: bigint }>()
  for (const { cells, header } of rows) {
    if (cells.includes('记账日') && (cells.includes('人民币金额') || cells.includes('美元金额'))) {
      labels = cells
      currency = cells.includes('美元金额') ? 'USD' : 'CNY'
      itemized.add(currency)
      continue
    }
    if (header) { if (!cells.length) labels = []; continue }
    if (!cells.some(value => dated.test(value)) ||
        (!labels.length && !cells.some(value => /^[¥￥$]\s*-?\s*\d/.test(value)))) continue
    try {
      const get = (name: string) => cells[labels.indexOf(name)] ?? ''
      const post = get('记账日')
      const description = get('交易摘要')
      if (!cutoff || !post || !description || cells.length !== labels.length) throw new IntakeError('Invalid CMB detail row')
      const postedAt = date(post, cutoff)
      const accountAmount = amount(get(currency === 'USD' ? '美元金额' : '人民币金额'))
      const original = get('交易地金额')
      if (!accountAmount) { statement.skipped++; continue }
      const card = get('卡号末四位')
      const type = accountAmount < 0 ? /还款/.test(description) ? 'repayment' : 'refund' : 'purchase'
      const item: BillRow = {
        providerId: '', originalId: '', merchantRef: '', date: get('交易日') ? date(get('交易日'), postedAt) : postedAt,
        type, status: 'posted', method: /^\d{4}$/.test(card) ? card : '', counterparty: description,
        description, direction: accountAmount < 0 ? '收入' : '支出', cents: Math.abs(accountAmount), fee: 0,
        card: { currency, postedAt, ...charged(original) },
      }
      statement.rows.push(item)
      const total = totals.get(currency) ?? { debit: 0n, credit: 0n }
      if (accountAmount < 0) total.credit -= BigInt(accountAmount)
      else total.debit += BigInt(accountAmount)
      totals.set(currency, total)
    } catch (error) {
      if (!(error instanceof IntakeError)) throw error
      statement.rejected++
    }
  }
  statement.parsed = statement.rows.length
  const notes: string[] = []
  for (const summary of summaries) {
    const values = summary.values.filter(value => /^[¥￥$]\s*-?\s*\d/.test(value))
    if (!summary.named && values.length < 2) continue
    try {
      if (values.length !== 6 || values.some(value => value.startsWith('$') !== values[0].startsWith('$'))) throw new IntakeError('Invalid summary')
      const code = values[0].startsWith('$') ? 'USD' : 'CNY'
      const [balance, previous, paid, debits, adjustment, interest] = values.map(value => BigInt(amount(value)))
      const total = totals.get(code)
      statement.owed = [...statement.owed ?? [], { currency: code, cents: Number(balance) }]
      if (balance !== previous - paid + debits - adjustment + interest ||
          (total && (total.debit !== debits + interest || total.credit !== paid + adjustment)) ||
          (!total && itemized.has(code) && (debits + interest !== 0n || paid + adjustment !== 0n))) {
        notes.push(`${code} details or balance disagree with printed account summary`)
      }
    } catch (error) {
      if (!(error instanceof IntakeError)) throw error
      notes.push('Unreadable CMB account summary')
    }
  }
  if (statement.rejected) notes.push(`${statement.rejected} unreadable CMB detail rows`)
  if (!itemized.size && !statement.rejected) notes.push('CMB summary-only mail')
  if (itemized.size && !summaries.length) notes.push('CMB account summary not printed')
  statement.coverageNote = notes.join('. ') || null
  return statement
}

export default {
  id: 'cmb-credit-mail', source: 'cmb_credit', bank: '招商银行', product: 'credit', name: '招行信用卡', kind: 'mail', oneBill: true,
  mail: {
    key: 'cmb', place: 3, env: 'CMB', label: '招行信用卡月账单', sender: 'ccsvc@message.cmbchina.com',
    bill: { in: 'inline', prints: /到期还款日|本期应还|本期账单金额|最低还款额/ }, names: /招商银行[\s\S]{0,30}信用卡|招行信用卡/,
  },
  detect: ({ subject, html }) => /招商银行/.test(bands(html).text + subject),
  read: ({ filename, subject, html }) => read(filename, subject, html),
} satisfies StoredProvider<'mail'>
