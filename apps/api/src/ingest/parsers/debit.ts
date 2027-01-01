import { createHash } from 'node:crypto'
import { cents, IntakeError, type BillRow, type Statement } from '../parser'
import { deposit, cardRepayment, cardTransfer } from '../providers/booking'
import { bankOf, type DebitSource, sourcesOf } from '../providers/index'
import { maskNumbers } from '../providers/values'
import { compact } from './pdf'

/** The bank of every source that is the statement of a debit card. */
export const debitBanks: Record<DebitSource, string> = { cmb_debit: '招商银行', cgb_debit: '广发银行',
  ...Object.fromEntries(sourcesOf('debit').map(source => [source, bankOf(source)!.bank])) }
export const debitSources = Object.keys(debitBanks) as DebitSource[]
export const isDebit = (source: string | undefined): source is DebitSource => debitSources.some(item => item === source)

const walletNames = { alipay: /支付宝|余额宝|天弘/, wechat: /财付通|微信|零钱/ }
const walletMoveText = /^(?:提现|转出|充值|转入|余额宝|零钱通?)+$/
const otherPurpose = /工资|薪|奖金|报销|劳务|贷款|赎回|利息|结息|分红|还款|退款|退货|保险/
const organization = /公司|银行|中心|清算|备付金/

/**
 * Whether the text of a row allows that it moves money between this card and the wallet.
 * 'likely' names the wallet, the holder or nobody. 'possible' names another organization, so only the owner can tell.
 */
export function walletMove(row: Pick<BillRow, 'type' | 'direction' | 'counterparty'>, wallet: 'alipay' | 'wechat', kind = debitKind(row)) {
  if (!['self', 'person', 'other'].includes(kind)) return undefined
  const [summary, party] = [row.type, row.counterparty].map(text => text.normalize('NFKC').replace(/[\s\d*]/g, ''))
  if (otherPurpose.test(summary)) return undefined
  const other = walletNames[wallet === 'alipay' ? 'wechat' : 'alipay']
  if (!walletNames[wallet].test(summary + party) && other.test(summary + party)) return undefined
  // A wallet prefix can stand before the name of the person who paid.
  const name = party.replace(/^(?:支付宝|财付通|微信(?:支付)?)[-—_]*/, '')
  if (!name || name === '本人' || walletMoveText.test(name) || walletNames[wallet].test(name)) return 'likely'
  if (!organization.test(name)) return undefined
  return walletNames[wallet].test(summary + party) || /备付金/.test(name) ? 'likely' : 'possible'
}

export const quickPayment = /快捷支付|一网通支付/
export const quickRefund = /快捷退款/
export const fundCompany = /基金销售有限公司/
const insurer = /保险|人寿|财险|寿险/
const housingFund = /住房公积金|住房基金|公积金.*中心/
const insuranceDebit = /实时代收业务付款|集中代收.*业务付款|代扣保险费/

/** Certificates of deposit and time deposits at the same bank. */
export const depositText = /大额存单|定期存款|整存整取|定期(?:开户|存入|转存|支取|销户|到期|还本)|转(?:存)?定期/
const depositInterest = /^(?:大额存单|定期|整存整取)[^本]*(?:付息|派息|结息|利息)/
const interest = new Set(['账户结息', '结息转入'])
const sent = new Set(['转账汇款', '转账支出'])
const received = new Set(['汇入汇款', '网银入账', '普通汇兑'])

export type DebitKind = 'salary' | 'interest' | 'repayment' | 'self' | 'person' | 'quick' | 'refund' | 'insurance' | 'deposit' | 'loan' | 'fund' | 'other'

/** What a row means, from its summary, direction and counterparty. 本人 stands for the account holder. */
export function debitKind({ type, direction, counterparty }: Pick<BillRow, 'type' | 'direction' | 'counterparty'>): DebitKind {
  const summary = type.normalize('NFKC').replace(/\s/g, '')
  const out = direction === '支出'
  const self = counterparty === '本人'
  if (!out && summary === '代发工资') return 'salary'
  if (!out && (interest.has(summary) || depositInterest.test(summary))) return 'interest'
  if (out && summary === '信用卡自动还款') return 'repayment'
  // A repayment can print the holder as counterparty, but the money leaves for good.
  if (out && /贷款还款/.test(summary)) return 'loan'
  if (!out && !quickRefund.test(summary) && housingFund.test(counterparty)) return 'fund'
  if (out ? sent.has(summary) : received.has(summary)) return self ? 'self' : 'person'
  if (out && quickPayment.test(summary)) return 'quick'
  if (!out && quickRefund.test(summary)) return 'refund'
  if (out && insuranceDebit.test(summary) && insurer.test(counterparty)) return 'insurance'
  if (depositText.test(summary) && (self || !counterparty || /银行/.test(counterparty))) return 'deposit'
  return 'other'
}

const storedKinds: Record<string, DebitKind> = { [cardTransfer]: 'self', [deposit]: 'deposit', [cardRepayment]: 'repayment' }
/** The same for a booked row. The folders in providers say it with the category, the older importers with the text. */
export function bookedKind({ source, kind, category, description, counterparty, out }: {
  source: string; kind: string; category: string | null; description: string; counterparty: string; out: boolean
}): DebitKind {
  if (!bankOf(source)) return debitKind({ type: description, counterparty, direction: out ? '支出' : '收入' })
  if (kind === 'transfer') return storedKinds[category ?? ''] ?? 'other'
  // Whatever else the bank names is no move between two accounts of the owner.
  return kind === 'refund' ? 'refund' : category === cardTransfer ? 'person' : category ? 'insurance' : 'other'
}

const amountPattern = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/
export const isAmount = (text: string) => amountPattern.test(text)
export const signedCents = (text: string) => (text.startsWith('-') ? -1 : 1) * cents(text.replace(/[-+,]/g, ''))

export const realDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) &&
  new Date(text).toISOString().slice(0, 10) === text

export type DebitLine = { date: string; amount: number; balance: number; summary: string; party: string; account?: string }

/** Turns the lines of a statement, oldest first, into rows. broken makes the message for a line that does not continue the balance. */
export function debitStatement({ source, last4, holder, from, to, lines, broken }: {
  source: DebitSource; last4: string; holder: string; from: string; to: string; lines: DebitLine[]; broken: (index: number) => string
}): Statement {
  const isHolder = (name: string) => compact(name.normalize('NFKC').replace(/[\d*]/g, '')) === compact(holder.replace(/[\d*]/g, ''))
  const holderText = new RegExp([...compact(holder)].map(c => c.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')).join('\\s*'), 'gu')
  // Only the last four digits of an account are stored, and never the holder's name.
  const scrub = (text: string) => {
    const masked = maskNumbers(text)
    return holder.length > 1 ? masked.replace(holderText, '本人') : masked
  }
  const rows: BillRow[] = []
  const closing: { date: string; cents: number }[] = []
  const occurrences = new Map<string, number>()
  for (const [index, { date, amount, balance, summary, party, account }] of lines.entries()) {
    if (index && lines[index - 1].balance + amount !== balance) throw new IntakeError(broken(index))
    const type = scrub(summary)
    const counterparty = isHolder(party) ? '本人' : scrub(party)
    const direction = amount < 0 ? '支出' : '收入'
    // CGB columns move between files, so a Latin name can wrap at another place. CMB ids were stored with the name as printed.
    const identity = JSON.stringify([date, amount, balance, type, source === 'cmb_debit' ? counterparty : compact(counterparty)])
    const occurrence = (occurrences.get(identity) ?? 0) + 1
    occurrences.set(identity, occurrence)
    const kind = debitKind({ type, direction, counterparty })
    const plainType = type.normalize('NFKC').replace(/\s/g, '')
    const peer = kind === 'self' ? /[\d*]{3,}\d{4}$/.exec(compact((account ?? party).normalize('NFKC')))?.[0].slice(-4) : undefined
    rows.push({
      providerId: createHash('sha256').update(`${identity}${occurrence}`).digest('hex'), originalId: '', merchantRef: '',
      date, type, status: 'posted', method: last4, counterparty, description: type, direction, cents: Math.abs(amount), fee: 0,
      // Rows that may name a person stay on this device. The mark is part of the stored row, so it must not change for
      // CMB: a statement uploaded again would then conflict with its own earlier rows.
      private: ['person', 'loan', 'fund', 'other'].includes(kind) ||
        kind === 'deposit' && !(plainType === '大额存单还本' && direction === '收入' && counterparty === '本人') ||
        ['self', 'interest'].includes(kind) && !['转账汇款', '汇入汇款', '账户结息'].includes(plainType),
      ...(peer && { peer }),
    })
    closing.push({ date: date.slice(0, 10), cents: balance })
  }
  return {
    source, exportedAt: to, rows, parsed: rows.length, skipped: 0, rejected: 0, headerTotal: null, coverageNote: null,
    balances: { last4, from, to, opening: lines[0].balance - lines[0].amount, closing },
  }
}
