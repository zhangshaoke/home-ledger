import type { Prisma } from '../generated/client'
import { digest, type ParsedFile } from './archive'
import { cardDigits, creditCard, foldDailyAccounts } from './cards'
import { type CardItem, confirmDailies, unconfirmedReason } from './daily'
import { type Account, accountPlacer, alipayId, bankName, huabei, isWallet, type Login, moveCorrections, nameCredit } from './login-accounts'
import { payee } from '../modules/categories/person-name'
import type { Balances, BillRow, Statement } from './parser'
import { debitKind, depositText, fundCompany, quickRefund } from './parsers/debit'
import { accountOf, bookingOf, loanField, otherField, possiblySameReason, walletOf } from './providers/booking'
import { bankOf, dailyPrefix, debitSources, type DebitSource, isCredit, isDebit, isShop, oneBill, type ShopSource } from './providers/index'
import { type Earlier, type Overlap, withholdCovered } from './providers/overlap'
import { shopAccount, shopCredit, shopOtherPayer } from './shops'

type Source = Statement['source']
type Store = Prisma.TransactionClient
type Event = {
  kind: string
  state: string
  reason: string | null
  category: string | null
  legs: { account: Account; cents: number }[]
  fee?: { account: Account; cents: number }
}

// The accounts below are those of the first login. accountPlacer gives every other login its own.
const wallet = (source: Source): Account => source === 'wechat'
  ? { id: 'wechat-balance', name: '微信零钱', kind: 'wallet' }
  : { id: alipayId, name: '余额宝', kind: 'wallet' }
const transit: Account = { id: 'in-transit', name: '在途资金', kind: 'clearing' }
const wechatFund: Account = { id: 'wechat-fund', name: '零钱通', kind: 'fund' }

function bankAccount(method: string): Account | undefined {
  const card = /^([\p{Script=Han}]{2,30}?)(信用卡|储蓄卡|借记卡)?\s*[（(](?:[*•\s]*|\d{5,15})(\d{4})[）)]$/u.exec(method)
  if (!card) return undefined
  const bank = card[1]
  return { id: `bank:${bank}:${card[3]}`, name: `${bank} ${card[3]}`, kind: card[2] === '信用卡' ? 'liability' : 'bank' }
}

export function funding(source: Source, method: string): Account | undefined {
  if (isShop(source)) return shopAccount(source, method) ?? bankAccount(method)
  if (/^(零钱|微信零钱|余额|支付宝余额)$/.test(method)) return wallet(source)
  if (source === 'alipay') {
    if (method === '账户余额' || method === '账户余额(个人余额)') return wallet(source)
    const [payment, ...promotions] = method.split('&').map(part => part.trim())
    if (promotions.length && promotions.every(part =>
      /(?:优惠|立减|立减金|券|红包|折扣|国家补贴)$/.test(part) && !funding(source, part))) return funding(source, payment)
  }
  if (method === '零钱通') return wechatFund
  if (method === '余额宝') return wallet('alipay')
  if (method === '花呗' || source === 'alipay' && /^(?:[\p{Script=Han}]{2,12}银行)?信用购$/u.test(method)) return huabei
  return bankAccount(method)
}

/** Somebody else paid: the owner of the 亲情卡, or a person who was asked to pay. */
export const paidByOtherReason = 'paid_by_other'
export function otherPayer(source: string, method: string) {
  if (isShop(source)) return shopOtherPayer(method)
  if (source !== 'alipay') return null
  return /^亲情卡(?=$|[（(&])/.test(method) ? '亲情卡' : /^他人代付(?:账户)?(?=$|[（(&])/.test(method) ? '他人代付' : null
}

const merchant: Account = { id: 'wechat-merchant', name: '微信经营账户', kind: 'wallet' }
const licaitong: Account = { id: 'wechat-licaitong', name: '微信理财通', kind: 'fund' }

const isRefund = (source: Source, row: BillRow) => source === 'wechat'
  ? row.type.endsWith('-退款')
  : row.type === '退款' || row.status === '退款成功'

const isFundYield = (source: Source, row: BillRow) =>
  source === 'alipay' && row.direction === '不计收支' && (/^余额升级服务.{0,20}收益发放$/.test(row.description) || row.type === '投资理财' &&
  /^余额宝-(?:\d{4}-\d{2}-\d{2}|\d{4}\.\d{2}\.\d{2}|\d{1,2}月\d{1,2}日)-收益发放$/.test(row.description))

export const fundPurchase = /^蚂蚁财富-(.+)-买入$/
const fundSale = /^.+-卖出至余额宝$/
const fundDividend = /^蚂蚁财富-.+-现金分红至余额宝$/
export const fundTransitReason = 'fund_in_transit'
export const isFundTransitDescription = (description: string) =>
  fundPurchase.test(description) || fundSale.test(description) || fundDividend.test(description)

type Endpoints = [Account | undefined, Account | undefined]
type TransferRule = (payment: Account | undefined, method: string) => Endpoints
const bankEndpoint = (payment: Account | undefined) => payment?.id.startsWith('bank:') ? payment : undefined
const wechatTransfers = new Map<string, TransferRule>([
  ['零钱提现', payment => [wallet('wechat'), bankEndpoint(payment)]],
  ['零钱充值', payment => [bankEndpoint(payment), wallet('wechat')]],
  ['经营账户提现', payment => [merchant, bankEndpoint(payment)]],
  ['经营账户充值', payment => [bankEndpoint(payment), merchant]],
  ['信用卡还款', payment => [payment, undefined]],
  ['购买理财通', payment => [payment, licaitong]],
])
const alipayWallet = wallet('alipay')
const alipayCashMovements = new Map<string, TransferRule>([
  ['提现-实时提现', (payment, method) => [alipayWallet, method === '余额宝' ? alipayWallet : bankEndpoint(payment)]],
  ['充值-普通充值', (payment, method) => [method === '余额宝' ? alipayWallet : bankEndpoint(payment), alipayWallet]],
])
const alipayFundInflow: TransferRule = payment => [payment, alipayWallet]
const alipaySystems = new Map<string, Map<string, TransferRule>>([
  ['投资理财', new Map<string, TransferRule>([
    ['余额宝-转入', alipayFundInflow],
    ['余额宝-单次转入', alipayFundInflow],
    ['余额宝-单笔转入', alipayFundInflow],
    ['余额宝-自动转入', alipayFundInflow],
    ['余额宝-安心自动充-自动攒入', alipayFundInflow],
    // Money that reached 余额 and went on to 余额宝. From anywhere else it would be new money.
    ['转账收款到余额宝', (_, method) => /^账户余额/.test(method) ? [alipayWallet, alipayWallet] : [undefined, undefined]],
    ['余额宝-转出到余额', () => [alipayWallet, alipayWallet]],
    ['余额宝-转出到银行卡', payment => [alipayWallet, bankEndpoint(payment)]],
  ])],
  ['账户存取', alipayCashMovements],
  ['其他', alipayCashMovements],
  ['信用借还', new Map<string, TransferRule>([
    ['花呗主动还款', payment => [payment, huabei]],
    ['花呗自动还款', payment => [payment, huabei]],
    ['花呗提前还款', payment => [payment, huabei]],
  ])],
])

/** The credit card of a bank that a repayment can only mean, by the name of the bank. */
type CreditCards = (bank: string) => Account | undefined

function transferAccounts(source: Source, row: BillRow, creditCards: CreditCards): Endpoints | undefined {
  const payment = funding(source, row.method)
  if (source === 'alipay') {
    if (row.direction !== '不计收支') return undefined
    const rule = alipaySystems.get(row.type)?.get(row.description)
    if (rule) return rule(payment, row.method)
    if (row.type === '信用借还') {
      if (row.description === '信用卡还款') return [payment, creditCards(row.counterparty)]
      if (/花呗|信用购/.test(`${row.counterparty} ${row.description}`) && /还款/.test(row.description + row.status)) return [payment, huabei]
    }
    if (row.type === '投资理财') {
      if (/^余额宝-.{1,20}-自动攒入$/.test(row.description)) return [payment, alipayWallet]
      if (fundPurchase.test(row.description)) return [payment, undefined]
      if (fundSale.test(row.description) || fundDividend.test(row.description)) return [undefined, alipayWallet]
    }
    return undefined
  }
  const rule = wechatTransfers.get(row.type)
  if (rule) return rule(payment, row.method)
  // The variable endpoint is part of the provider-controlled transaction type.
  const into = /^转入零钱通-来自(.+)$/.exec(row.type)
  if (into) return [funding(source, into[1]) ?? payment, wechatFund]
  const out = /^零钱通转出-到(.+)$/.exec(row.type)
  if (out) return [wechatFund, funding(source, out[1])]
  return undefined
}

const isClosed = (row: BillRow) => /^(交易关闭|已关闭|已取消|已撤销)$/.test(row.status)
const isVoid = (row: BillRow) => /^(未支付|支付失败|还款失败|交易失败|未付款)$/.test(row.status)
const isSettled = (row: BillRow) =>
  /^(支付成功|交易成功|等待确认收货|等待收货|已支付|交易完成|充值完成|充值成功|已到账|已存入零钱|已存入经营账户|已收钱|已转账|提现已到账|朋友已收钱|对方已收钱|资金已到账|还款成功|转入成功|转出成功|已全额退款|部分退款|已部分退款|已退回零钱|退款成功)$/.test(row.status) ||
  /^已退款(?:[（(][¥￥]?\d+(?:\.\d+)?[）)]|[¥￥]\d+(?:\.\d+)?)$/.test(row.status)

function event(source: Source, row: BillRow, conflict: string | null, parent: BillRow | undefined, hasRefund: boolean, creditCards: CreditCards): Event {
  const refund = isRefund(source, row)
  const yieldIncome = !refund && isFundYield(source, row)
  const fundRefund = refund && source === 'alipay' && parent?.type === '投资理财' &&
    parent.direction === '不计收支' && fundPurchase.test(parent.description)
  const transfer: Endpoints | undefined = fundRefund
    ? [undefined, funding(source, parent!.method) ?? funding(source, row.method)]
    : refund || yieldIncome ? undefined : transferAccounts(source, row, creditCards)
  const fundTransit = fundRefund || source === 'alipay' && row.type === '投资理财' &&
    isFundTransitDescription(row.description)
  const result: Event = {
    kind: transfer ? 'transfer' : refund ? 'refund' : yieldIncome || row.direction === '收入' ? 'income' : 'expense',
    state: 'posted',
    reason: null,
    category: refund ? parent?.type ?? null : yieldIncome ? '理财收益' : row.type,
    legs: [],
  }
  const unresolved = (reason: string): Event => ({ ...result, state: 'unresolved', reason })
  if (conflict && conflict !== 'ambiguous_no_id_repeat') return unresolved(conflict)
  if (isVoid(row) || source === 'alipay' && (row.cents === 0 ||
      row.status === '冻结成功' && row.direction === '不计收支' ||
      isClosed(row) && !hasRefund && (row.direction === '收入' || row.direction === '不计收支' && !row.method))) return { ...result, state: 'voided' }
  if (isClosed(row) && !hasRefund) return unresolved('closed_without_capture_evidence')
  if (!isSettled(row) && !isClosed(row) && !(source === 'alipay' && row.status === '代付成功' && row.direction === '支出')) return unresolved('unverified_status')
  if (otherPayer(source, row.method)) return { ...unresolved(paidByOtherReason), kind: refund ? 'refund' : row.direction === '收入' ? 'income' : 'expense' }
  if (/[+＋、/&＆]|红包|优惠|立减|优惠券/.test(row.method) && !(source === 'alipay' && funding(source, row.method))) return unresolved('unproven_split_funding')

  if (transfer) {
    const [from, to] = transfer
    // Between the pockets of Alipay the money stays in one account.
    if ((from && to && from.id === to.id && from.id !== alipayId) || row.fee > row.cents) return unresolved('invalid_transfer_evidence')
    if (!from && !to) return unresolved('unknown_transfer_counterpart')
    const debit = from ?? transit
    const credit = to ?? transit
    const principal = row.cents - row.fee
    result.legs = [{ account: debit, cents: -principal }, { account: credit, cents: principal }]
    if (row.fee) result.fee = { account: debit, cents: -row.fee }
    if (!from || !to) result.reason = fundTransit ? fundTransitReason : 'unknown_transfer_counterpart'
  } else {
    if (!refund && !yieldIncome && !['支出', '收入'].includes(row.direction)) return unresolved('unknown_direction')
    const creditedWallet = source === 'wechat' && !row.method && row.direction === '收入'
      ? row.status === '已存入零钱' ? wallet(source) : row.status === '已存入经营账户' ? merchant : undefined
      : source === 'alipay' && !row.method && row.direction === '收入' && row.status === '交易成功' ? alipayWallet : undefined
    const account = (yieldIncome ? alipayWallet : funding(source, row.method)) ?? creditedWallet ??
      (refund && !row.method && parent ? funding(source, parent.method) : undefined)
    if (!account) {
      // A linked settled refund proves capture but does not prove the original funding account.
      if (!refund && hasRefund && row.direction === '支出') return { ...result, reason: 'unknown_funding_account' }
      return unresolved('unknown_funding_account')
    }
    const creditsAccount = result.kind === 'income' || refund && row.direction !== '支出'
    result.legs = [{ account, cents: creditsAccount ? row.cents : -row.cents }]
    if (source === 'wechat' && row.type === '二维码收款' && row.direction === '收入' && row.fee) {
      if (row.fee > row.cents) return { ...unresolved('invalid_transfer_evidence'), legs: [] }
      result.fee = { account, cents: -row.fee }
    }
    if (refund && !parent) result.reason = 'unlinked_refund'
  }
  result.reason ??= conflict
  return result
}

function cardEvent(row: BillRow, conflict: string | null): Event {
  const foreign = row.card?.currency === 'USD' && !row.card.daily
  const kind = row.type === 'repayment' ? 'transfer' : row.type === 'refund' ? 'refund' : 'expense'
  const card = creditCard(row.method, foreign)
  const legs = kind === 'transfer'
    ? [{ account: transit, cents: -row.cents }, { account: card, cents: row.cents }]
    : [{ account: card, cents: kind === 'refund' ? row.cents : -row.cents }]
  return {
    kind, state: 'posted', category: null, legs,
    reason: conflict ?? (kind === 'transfer' ? 'unknown_transfer_counterpart' : kind === 'refund' ? 'unlinked_refund' : null),
  }
}

const bankCard = (source: DebitSource, last4: string): Account => bankAccount(`${bankOf(source)!.bank}储蓄卡(${last4})`)!

function debitEvent(source: DebitSource, row: BillRow, conflict: string | null): Event {
  const account = bankCard(source, row.method)
  const out = row.direction === '支出'
  const signed = out ? -row.cents : row.cents
  const plain = (kind: string, category: string | null = null, reason: string | null = null): Event =>
    ({ kind, state: 'posted', category, reason: conflict ?? reason, legs: [{ account, cents: signed }] })
  const transfer = (category: string, reason = 'unknown_transfer_counterpart'): Event => ({
    kind: 'transfer', state: 'posted', category, reason: conflict ?? reason,
    legs: out ? [{ account, cents: signed }, { account: transit, cents: row.cents }]
      : [{ account: transit, cents: -row.cents }, { account, cents: signed }],
  })
  switch (debitKind(row)) {
    case 'salary': return plain('income', '工资')
    case 'interest': return plain('income', '利息')
    case 'loan': return plain('expense', '房租房贷')
    case 'fund': return plain('income', '公积金')
    case 'insurance': return plain('expense', '保险')
    case 'repayment': return transfer('信用还款')
    case 'deposit': return transfer('大额存单')
    case 'self': return transfer('转账汇款')
    case 'person': return plain(out ? 'expense' : 'income', '转账汇款')
    case 'refund': return plain('refund', null, 'unlinked_refund')
    case 'quick': return fundCompany.test(row.counterparty) ? transfer('投资理财', fundTransitReason) : plain('expense')
    default: return plain(out ? 'expense' : 'income')
  }
}

/** Two formats of one bank print the same payment in different words, so that is no conflict here. */
function providerEvent(source: Source, row: BillRow): Event {
  const account = accountOf(source, row.method, row.card!.currency)
  const into = row.direction === '收入'
  const { kind, category } = bookingOf(bankOf(source)!.product as 'debit' | 'credit', row)
  const legs = [{ account, cents: into ? row.cents : -row.cents }]
  const reason = kind === 'refund' ? 'unlinked_refund' : kind !== 'transfer' ? null : row.role === 'investment' ? fundTransitReason : 'unknown_transfer_counterpart'
  if (kind === 'transfer') legs[into ? 'unshift' : 'push']({ account: transit, cents: into ? -row.cents : row.cents })
  return { kind, category, legs, state: 'posted', reason }
}

/**
 * What a shop lists, as a payment of its own. It counts only while no wallet or bank has the same one, which modules/matching/shops.ts
 * decides after every import.
 */
function shopEvent(source: ShopSource, row: BillRow, linked: boolean): Event {
  const account = funding(source, row.method)
  const into = row.direction === '收入'
  const { kind, category } = bookingOf('debit', row)
  if (kind === 'transfer') {
    const legs = [{ account: account ?? transit, cents: -row.cents }, { account: shopCredit(source), cents: row.cents }]
    return { kind, category, legs, state: 'posted', reason: account ? null : 'unknown_transfer_counterpart' }
  }
  const unresolved = row.role === 'unknown' ? 'unknown_direction' : otherPayer(source, row.method) ? paidByOtherReason : null
  if (unresolved) return { kind, category: null, legs: [], state: 'unresolved', reason: unresolved }
  return { kind, category, legs: account ? [{ account, cents: into ? row.cents : -row.cents }] : [], state: 'posted',
    reason: !account ? 'unknown_funding_account' : kind === 'refund' && !linked ? 'unlinked_refund' : null }
}

/** The only purchase that a refund without a number of its own order can mean: the same goods, not later and not cheaper. */
function purchaseOf(refund: Selected, purchases: Selected[]) {
  const { row } = refund
  const fits = purchases.filter(({ row: other }) => other.date <= row.date && other.cents >= row.cents)
  const equal = fits.filter(item => item.row.cents === row.cents)
  const [only, ...more] = equal.length ? equal : fits
  return more.length ? undefined : only?.id
}

// Printed balances become snapshots. Ids with this prefix were read from a statement, others were typed in.
export const statementSnapshot = 'statement:'

async function applyBalances(db: Store, source: DebitSource, { last4, from, to, opening, closing }: Balances, currency = 'CNY') {
  const account = accountOf(source, last4, currency)
  await db.account.upsert({ where: { id: account.id }, create: account, update: {} })
  const dayBefore = (date: string) => new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10)
  const at = (date: string) => closing.reduce((balance, row) => row.date <= date ? row.cents : balance, opening)
  const existing = await db.balanceSnapshot.findMany({ where: { accountId: account.id } })
  // A later export knows the whole of an earlier day, so it may replace what an earlier statement read for it.
  for (const snapshot of existing) {
    const date = snapshot.effectiveAt.slice(0, 10)
    const cents = BigInt(at(date))
    if (snapshot.id.startsWith(statementSnapshot) && date >= dayBefore(from) && date < to && snapshot.balanceCents !== cents) {
      await db.balanceSnapshot.update({ where: { id: snapshot.id }, data: { balanceCents: cents, acknowledged: false } })
    }
  }
  const taken = new Set(existing.map(snapshot => snapshot.effectiveAt.slice(0, 10)))
  for (const date of [dayBefore(closing[0].date), closing[closing.length - 1].date]) {
    if (taken.has(date)) continue
    await db.balanceSnapshot.create({ data: {
      id: statementSnapshot + digest(JSON.stringify([account.id, date])), accountId: account.id,
      effectiveAt: `${date} 23:59:59.999`, balanceCents: BigInt(at(date)),
    } })
  }
}

// A transaction insert uses fewer than 20 bind parameters per row.
function* chunks<T>(values: T[], size = 48) {
  for (let offset = 0; offset < values.length; offset += size) yield values.slice(offset, offset + size)
}

type Item = { record: Prisma.SourceRecordCreateManyInput & { id: string }; observation: Prisma.ObservationCreateManyInput }

/** The record of every row of a file. Equal rows without a number are counted. */
export function recordsOf({ source, rows }: Pick<Statement, 'source' | 'rows'>, login?: Login) {
  const occurrences = new Map<string, number>()
  return rows.map(row => {
    const sourceAccount = isShop(source) ? source : row.origin || isDebit(source) ? `${source}:${row.method}`
      : row.card ? `${row.card.daily ? dailyPrefix : `${source}:`}${row.card.currency}:${row.method || 'billing'}` : login ?? source
    // What the owner is asked about a row is no part of what it is.
    const contentHash = digest(JSON.stringify({ ...row, unclear: undefined }))
    const occurrence = (occurrences.get(contentHash) ?? 0) + 1
    occurrences.set(contentHash, occurrence)
    const id = digest(JSON.stringify([source, sourceAccount, row.providerId ? ['id', row.providerId] : ['content', contentHash, occurrence]]))
    return { row, payload: JSON.stringify(row), record: { id, source, sourceAccount, providerId: row.providerId || null, contentHash: row.providerId ? id : contentHash, occurrence: row.providerId ? 1 : occurrence } }
  })
}

/**
 * Stores the files of banks. If a source comes in two formats, its files are stored one after the other, because each of them can
 * cover days of the next.
 */
export async function applyBanks(db: Store, batchId: string, files: ParsedFile[], earlier: Earlier[]) {
  const formats = (source: string) => new Set([...earlier, ...files.flatMap(({ statement }) => statement.provider ? [{ source: statement.source, provider: statement.provider.id }] : [])]
    .flatMap(item => item.source === source ? [item.provider] : []))
  const alone = files.filter(({ statement: { source, provider } }) => !provider || formats(source).size < 2)
  const changed = await applyStatements(db, batchId, alone)
  const overlaps = new Map<string, Overlap>()
  for (const file of files) {
    const { statement } = file
    const { source, provider } = statement
    if (alone.includes(file) || !provider) continue
    const { rows, overlap } = await withholdCovered(db, statement, earlier, new Map(recordsOf(statement).map(({ row, record }) => [row, record.id])))
    if (overlap) overlaps.set(file.hash, overlap)
    changed.push(...await applyStatements(db, batchId, [{ ...file, statement: { ...statement, rows } }]))
    earlier.push({ source, provider: provider.id, spans: provider.spans })
  }
  return { changed, overlaps }
}

/** Stores rows of one file as it says them. Returns the records that were not seen in this file before. */
export async function storeRows(db: Store, batchId: string, { hash, statement: { source, exportedAt } }: ParsedFile, rows: ReturnType<typeof recordsOf>) {
  const pending = new Map<string, Item>()
  for (const { row, payload, record } of rows) {
    const id = observationId(hash, record.id, payload)
    pending.set(id, { record, observation: { id, sourceRecordId: record.id, batchId, statementHash: hash, exportedAt, status: row.status, payload } })
  }
  const ids: string[] = []
  for (const candidates of chunks([...pending.values()])) {
    if (isWallet(source)) await keepIds(db, candidates)
    const alreadyObserved = new Set((await db.observation.findMany({
      where: { id: { in: candidates.map(item => item.observation.id) } }, select: { id: true }, take: candidates.length,
    })).map(item => item.id))
    const fresh = candidates.filter(item => !alreadyObserved.has(item.observation.id))
    if (!fresh.length) continue
    const records = new Map(fresh.map(item => [item.record.id, item.record]))
    const existing = await db.sourceRecord.findMany({
      where: { id: { in: [...records.keys()] } }, select: { id: true }, take: records.size,
    })
    for (const { id } of existing) records.delete(id)
    if (records.size) await db.sourceRecord.createMany({ data: [...records.values()] })
    await db.observation.createMany({ data: fresh.map(item => item.observation) })
    for (const item of fresh) ids.push(item.record.id)
  }
  return ids
}

/** login: whose wallet the files are of. A file of a bank names its card. */
export async function applyStatements(db: Store, batchId: string, files: ParsedFile[], login?: Login) {
  const changed = new Map<Source, Set<string>>()
  for (const file of files) {
    const { source } = file.statement
    const ids = changed.get(source) ?? new Set<string>()
    changed.set(source, ids)
    for (const id of await storeRows(db, batchId, file, recordsOf(file.statement, login))) ids.add(id)
  }
  const affected: string[] = []
  for (const [source, ids] of changed) if (ids.size) affected.push(...await reconcile(db, source, ids, login))
  for (const { statement: { source, balances, foreignBalances = [] } } of files) {
    if (!isDebit(source)) continue
    if (balances) await applyBalances(db, source, balances)
    for (const { currency, ...own } of foreignBalances) await applyBalances(db, source, own, currency)
  }
  return affected
}

export const observationId = (hash: string, recordId: string, payload: string) => digest(JSON.stringify([hash, recordId, digest(payload)]))

/** A row that was moved to its login keeps the id it was stored with, so it is looked up by what it says. */
async function keepIds(db: Store, items: Item[]) {
  const [{ record: { source, sourceAccount } }] = items
  const stored = await db.sourceRecord.findMany({ where: { source, sourceAccount, OR: [
    { providerId: { in: items.flatMap(item => item.record.providerId ?? []) } },
    { providerId: null, contentHash: { in: items.flatMap(item => item.record.providerId ? [] : item.record.contentHash) } },
  ] } })
  const key = (row: { providerId?: string | null; contentHash: string; occurrence: number }) => row.providerId ? `id ${row.providerId}` : `content ${row.contentHash} ${row.occurrence}`
  const ids = new Map(stored.map(record => [key(record), record.id]))
  // A row that the other login has under this id was once stored for this one.
  const taken = new Set((await db.sourceRecord.findMany({
    where: { id: { in: items.map(item => item.record.id) }, NOT: { sourceAccount } }, select: { id: true },
  })).map(record => record.id))
  for (const { record, observation } of items) {
    const id = ids.get(key(record)) ?? (taken.has(record.id) ? digest(record.id) : record.id)
    if (id === record.id) continue
    if (record.providerId) record.contentHash = id
    record.id = observation.sourceRecordId = id
    observation.id = observationId(observation.statementHash, id, observation.payload)
  }
}

/** Gives the rows of these files to another login. Returns the changed transactions, also those that stay. */
export async function moveStatements(db: Store, source: 'wechat' | 'alipay', from: Login, login: Login, hashes: string[]) {
  const moved: string[] = []
  const left: string[] = []
  const page = (after: string) => db.sourceRecord.findMany({
    where: { id: { gt: after }, source, sourceAccount: from, observations: { some: { statementHash: { in: hashes } } } }, include: { observations: true }, orderBy: { id: 'asc' }, take: 400,
  })
  const records: Awaited<ReturnType<typeof page>> = []
  for (let next = await page(''); next.length; next = await page(next[next.length - 1].id)) records.push(...next)
  const key = (row: { providerId: string | null; contentHash: string; occurrence: number }) => row.providerId ? `id ${row.providerId}` : `content ${row.contentHash} ${row.occurrence}`
  const targets = new Map((await db.sourceRecord.findMany({ where: { source, sourceAccount: login } })).map(record => [key(record), record]))
  const whole = records.filter(record => !targets.has(key(record)) && record.observations.every(item => hashes.includes(item.statementHash))).map(record => record.id)
  for (const ids of chunks(whole, 400)) await db.sourceRecord.updateMany({ where: { id: { in: ids } }, data: { sourceAccount: login } })
  moved.push(...whole)
  const done = new Set(whole)
  for (const { observations, confirmedById, ...record } of records) {
    if (done.has(record.id)) continue
    const own = observations.filter(item => hashes.includes(item.statementHash))
    const target = targets.get(key(record))
    // Both logins have this row, such as a transfer between them under one number.
    const id = target?.id ?? digest(JSON.stringify([source, login, record.providerId ?? record.contentHash, record.occurrence]))
    if (!target) await db.sourceRecord.create({ data: { ...record, confirmedById, id, sourceAccount: login, contentHash: record.providerId ? id : record.contentHash } })
    for (const { id: old, ...item } of own) {
      await db.observation.delete({ where: { id: old } })
      const data = { ...item, sourceRecordId: id, id: observationId(item.statementHash, id, item.payload) }
      await db.observation.upsert({ where: { id: data.id }, create: data, update: {} })
    }
    // What the owner hid stays hidden for both.
    const hidden = await db.hiddenTransaction.findUnique({ where: { transactionId: record.id } })
    if (hidden?.hiddenAt) await db.hiddenTransaction.upsert({ where: { transactionId: id }, create: { ...hidden, transactionId: id }, update: { hiddenAt: hidden.hiddenAt } })
    moved.push(id)
    if (own.length < observations.length) left.push(record.id)
    else await dropRecord(db, record.id, id)
  }
  if (!moved.length) return []
  const changed = await reconcile(db, source, new Set(moved), login)
  await moveCorrections(db, login, changed)
  if (left.length) changed.push(...await reconcile(db, source, new Set(left), from))
  if (source === 'alipay') await nameCredit(db, from)
  return changed
}

/** Removes a row whose files all say the same as another one, which takes over what the owner said about it. */
async function dropRecord(db: Store, id: string, heir: string) {
  const row = await db.transaction.findUnique({ where: { sourceRecordId: id }, select: { id: true } })
  if (row) {
    for (const { eventId, field, value } of await db.ownerCorrection.findMany({ where: { eventId: row.id } })) {
      const key = { eventId: heir, field }
      if (!await db.ownerCorrection.findUnique({ where: { eventId_field: key } })) await db.ownerCorrection.create({ data: { ...key, value } })
      await db.ownerCorrection.delete({ where: { eventId_field: { eventId, field } } })
    }
    const note = await db.transactionAnnotation.findUnique({ where: { transactionId: row.id } })
    if (note && !await db.transactionAnnotation.findUnique({ where: { transactionId: heir } })) await db.transactionAnnotation.update({ where: { transactionId: row.id }, data: { transactionId: heir } })
    else if (note) await db.transactionAnnotation.delete({ where: { transactionId: row.id } })
    const loan = await db.loanChoice.findUnique({ where: { transactionId: row.id } })
    if (loan && !await db.loanChoice.findUnique({ where: { transactionId: heir } })) await db.loanChoice.update({ where: { transactionId: row.id }, data: { transactionId: heir } })
    else if (loan) await db.loanChoice.delete({ where: { transactionId: row.id } })
    await db.ownerCorrection.updateMany({ where: { OR: [{ field: 'parent' }, { field: { startsWith: otherField } }, { field: { startsWith: loanField } }], value: row.id }, data: { value: heir } })
    await deleteTransaction(db, row.id)
  }
  await db.sourceRecord.delete({ where: { id } })
}

/** Removes a transaction with its fee from everything that names it. What the owner said about it is up to the caller. */
export async function deleteTransaction(db: Store, id: string) {
  const ids = [id, `${id}:fee`]
  await db.holdingTrade.updateMany({ where: { cashTransactionId: id }, data: { cashTransactionId: null } })
  await db.matchDecision.deleteMany({ where: { OR: [{ winnerId: id }, { loserId: id }] } })
  await db.transaction.updateMany({ where: { mergedIntoId: id }, data: { mergedIntoId: null } })
  await db.transaction.updateMany({ where: { parentId: id }, data: { parentId: null } })
  await db.classification.deleteMany({ where: { transactionId: { in: ids } } })
  await db.posting.deleteMany({ where: { transactionId: { in: ids } } })
  await db.transaction.deleteMany({ where: { id: { in: ids } } })
}

type Selected = CardItem & {
  conflict: string | null
  parent?: string
}

// Statements stored before the other account's digits were kept say the same as a new export of them.
function withoutPeer(payload: string) {
  if (!payload.includes('"peer":')) return payload
  const row = JSON.parse(payload) as BillRow
  delete row.peer
  return JSON.stringify(row)
}

async function selectObservations(db: Store, source: Source, login?: Login) {
  const selected: Selected[] = []
  const pageSize = 96
  let after = ''
  for (;;) {
    const records = await db.sourceRecord.findMany({
      where: { source, sourceAccount: login, id: { gt: after } }, orderBy: { id: 'asc' }, take: pageSize,
      select: { id: true, providerId: true, confirmedById: true, transaction: { select: { id: true, parentId: true } } },
    })
    if (!records.length) break
    after = records[records.length - 1].id
    const grouped = new Map<string, { latest: Prisma.ObservationGetPayload<object>; tied: Set<string>; missing: Set<string>; multipleFiles: boolean }>()
    let observationAfter = ''
    for (;;) {
      const observations = await db.observation.findMany({
        where: { sourceRecordId: { in: records.map(record => record.id) }, id: { gt: observationAfter } },
        orderBy: { id: 'asc' }, take: pageSize,
      })
      if (!observations.length) break
      observationAfter = observations[observations.length - 1].id
      for (const observation of observations) {
        const { sourceRecordId, exportedAt, statementHash } = observation
        const payload = withoutPeer(observation.payload)
        let group = grouped.get(sourceRecordId)
        if (!group) {
          group = { latest: observation, tied: new Set(), missing: new Set(), multipleFiles: false }
          grouped.set(sourceRecordId, group)
        }
        group.multipleFiles ||= group.latest.statementHash !== statementHash &&
          (!isCredit(source) || group.latest.exportedAt !== exportedAt)
        if (exportedAt === null) group.missing.add(payload)
        if ((exportedAt ?? '') > (group.latest.exportedAt ?? '')) {
          group.latest = observation
          group.tied.clear()
        }
        if (exportedAt === group.latest.exportedAt) group.tied.add(payload)
      }
    }
    for (const record of records) {
      const group = grouped.get(record.id)
      if (!group) continue
      const { latest } = group
      const comparable = new Set([...group.tied, ...group.missing])
      const row = JSON.parse(latest.payload) as BillRow
      const conflict = [...comparable].some(payload => (JSON.parse(payload) as BillRow).status !== latest.status)
        ? 'conflicting_export_status'
        : comparable.size > 1 ? 'conflicting_export_details'
        : !record.providerId && group.multipleFiles ? 'ambiguous_no_id_repeat' : null
      selected.push({ id: record.id, row, conflict, exportedAt: latest.exportedAt, txId: record.transaction?.id, confirmedById: record.confirmedById, previousParent: record.transaction?.parentId ?? null })
    }
  }
  return selected
}

/** Reads the stored deposit rows again, which older versions booked as spending or income. */
export async function rebuildDeposits(db: Store) {
  const changed: string[] = []
  for (const source of debitSources) {
    const rows = await db.transaction.findMany({ where: { sourceRecord: { source }, OR: [{ description: { contains: '存单' } },
      { description: { contains: '定期' } }, { description: { contains: '整存' } }] }, select: { id: true, description: true } })
    const ids = rows.filter(row => depositText.test(row.description.normalize('NFKC').replace(/\s/g, ''))).map(row => row.id)
    if (ids.length) changed.push(...await reconcile(db, source, new Set(ids)))
  }
  return changed
}

/** Reads the open Alipay transfers again. A move between 余额 and 余额宝 stays inside one account. */
export async function rebuildPockets(db: Store) {
  const rows = await db.transaction.findMany({
    where: { sourceRecord: { source: 'alipay' }, kind: 'transfer', reason: 'unknown_transfer_counterpart' }, select: { id: true },
  })
  return rebuildRows(db, rows.map(row => row.id))
}

/** Reads the open Alipay rows again after more of their texts are understood. */
export async function rebuildOpen(db: Store) {
  const rows = await db.transaction.findMany({ where: { sourceRecord: { source: 'alipay' }, state: 'unresolved', mergedIntoId: null }, select: { id: true } })
  return rebuildRows(db, rows.map(row => row.id))
}

/** Reads the rows of the daily card mail again: their merchants, and the account of all cards. */
export async function rebuildDailies(db: Store) {
  const rows = await db.sourceRecord.findMany({ where: { sourceAccount: { startsWith: dailyPrefix } }, select: { id: true, confirmedById: true } })
  if (!rows.length) return []
  await foldDailyAccounts(db)
  return reconcile(db, oneBill.source, new Set(rows.map(row => row.confirmedById ?? row.id)))
}

/** Reads these transactions again as their files say. Whatever was corrected in them has to be applied after it. */
export async function rebuildRows(db: Store, ids: string[]) {
  const groups = new Map<string, { source: Source; login?: Login; records: Set<string> }>()
  for (const batch of chunks(ids, 400)) {
    for (const { id, source, sourceAccount } of await db.sourceRecord.findMany({ where: { transaction: { id: { in: batch } } }, select: { id: true, source: true, sourceAccount: true } })) {
      const login = isWallet(source) ? sourceAccount : undefined
      const key = login ?? source
      const group = groups.get(key) ?? { source: source as Source, login, records: new Set() }
      groups.set(key, group)
      group.records.add(id)
    }
  }
  const changed: string[] = []
  for (const { source, login, records } of groups.values()) changed.push(...await reconcile(db, source, records, login))
  return changed
}

/** The bank whose credit card a row was paid with. */
function creditCardBank(source: Source, row: BillRow) {
  const account = source === 'alipay' && isSettled(row) ? funding(source, row.method) : undefined
  return account?.kind === 'liability' && account.id.startsWith('bank:') ? { bank: bankName(account.id.split(':')[1]), account } : undefined
}

/** login is given for wallets, whose logins have nothing to do with each other here. */
export async function reconcile(db: Store, source: Source, changed: Set<string>, login: Login | undefined = isWallet(source) ? source : undefined) {
  const observed = await selectObservations(db, source, login)
  const used = new Set(observed.map(item => item.txId))
  const selected = source === oneBill.source ? await confirmDailies(db, observed, changed) : observed
  const isRefundRow = (row: BillRow) => row.role ? row.role === 'refund' : isCredit(source) ? row.type === 'refund'
    : isDebit(source) ? row.direction === '收入' && quickRefund.test(row.type) : isRefund(source, row)
  const originals = new Map(selected.filter(item => !isRefundRow(item.row) && item.row.providerId).map(item => [item.row.providerId, item]))
  const byMerchantRef = new Map<string, string | null>()
  for (const item of originals.values()) {
    const ref = item.row.merchantRef
    if (ref) byMerchantRef.set(ref, byMerchantRef.has(ref) ? null : item.id)
  }
  const goodsOf = ({ description }: BillRow) => description.replace(/^退款[-—]/, '').replace(/（已退款 [\d.]+）$/, '')
  const purchases = new Map<string, Selected[]>()
  if (isShop(source)) for (const item of selected) if (item.row.role === 'purchase') purchases.set(goodsOf(item.row), [...purchases.get(goodsOf(item.row)) ?? [], item])
  const byId = new Map(selected.map(item => [item.id, item]))
  const captured = new Set<string>()
  for (const item of selected) {
    if (!isRefundRow(item.row)) {
      if (changed.has(item.id) && item.previousParent) changed.add(item.previousParent)
      continue
    }
    const prefix = source === 'alipay' ? /^(\d{32}|\d{28})[_*].+$/.exec(item.row.providerId)?.[1] : undefined
    const original = originals.get(item.row.originalId || prefix || '')?.id
    item.parent = original ?? ((!item.row.originalId || source === 'alipay') ? byMerchantRef.get(item.row.merchantRef) ?? undefined : undefined)
      ?? (isShop(source) ? purchaseOf(item, purchases.get(goodsOf(item.row)) ?? []) : undefined)
    if (item.parent && isSettled(item.row) && !item.conflict) captured.add(item.parent)
    if (changed.has(item.id) || item.previousParent !== (item.parent ?? null)) {
      changed.add(item.id)
      if (item.parent) changed.add(item.parent)
      if (item.previousParent) changed.add(item.previousParent)
    }
  }
  // The first or a second card of a bank decides what the repayments that name only the bank mean.
  const paidBy = selected.flatMap(item => { const card = creditCardBank(source, item.row); return card ? [{ id: item.id, ...card }] : [] })
  if (paidBy.some(item => changed.has(item.id))) for (const { id, row } of selected) if (row.type === '信用借还' && row.description === '信用卡还款') changed.add(id)
  const affected = selected.filter(item => changed.has(item.id) || item.parent && changed.has(item.parent))
  const accounts = new Map<string, Account>()
  const transactions: Prisma.TransactionCreateManyInput[] = []
  const fees: Prisma.TransactionCreateManyInput[] = []
  const postings: Prisma.PostingCreateManyInput[] = []
  const oldFees: string[] = []
  const oldPostings: string[] = []
  const cards = await accountPlacer(db, login)
  const printed = (row: BillRow) => source === oneBill.source ? creditCard(row.method, false) : bankOf(source) && !isShop(source) ? undefined : funding(source, row.method)
  cards.prefer(affected.map(({ row }) => { const account = printed(row); return account ? cardDigits(account) : null }))
  const cardsOf = new Map<string, Map<string, Account>>()
  for (const { bank, account } of paidBy) {
    const own = cards.place(account)
    cardsOf.set(bank, (cardsOf.get(bank) ?? new Map<string, Account>()).set(own.id, own))
  }
  const creditCards: CreditCards = bank => {
    const own = [...cardsOf.get(bankName(bank.trim()))?.values() ?? []]
    return own.length === 1 ? own[0] : undefined
  }
  function addPosting(transactionId: string, date: string, leg: Event['legs'][number], currency: string) {
    const { cents } = leg
    const account = cards.place(leg.account)
    if (!accounts.has(account.id) || account.kind === 'liability') accounts.set(account.id, account)
    postings.push({ transactionId, accountId: account.id, amountCents: BigInt(cents), currency, effectiveAt: date })
  }
  for (const item of affected) {
    const row = item.row
    const exists = item.txId !== undefined
    // A transaction that moved to another record of the card keeps its id.
    let id = item.txId ?? item.id
    while (!exists && used.has(id)) id = digest(id)
    item.txId = id
    used.add(id)
    const parent = item.parent ? byId.get(item.parent) : undefined
    const projected = isShop(source) ? shopEvent(source, row, Boolean(item.parent)) : row.origin ? providerEvent(source, row) : isCredit(source) ? cardEvent(row, item.conflict ?? (item.unconfirmed ? unconfirmedReason : null))
      : isDebit(source) ? debitEvent(source, row, item.conflict)
      : event(source, row, item.conflict, parent?.row, captured.has(item.id), creditCards)
    // Its legs count as soon as the owner says that it is another payment.
    if (row.unclear) Object.assign(projected, { state: 'unresolved', reason: possiblySameReason })
    const currency = row.card?.currency ?? 'CNY'
    // The mail writes the wallet or device into the merchant. A row that a statement alone knows stays as printed.
    const paid = item.mail || row.card?.daily ? payee(row.counterparty) : null
    const data = {
      card: item.mail?.method || projected.legs.flatMap(leg => cardDigits(leg.account) ?? [])[0] || null,
      method: (isShop(source) ? row.method : row.origin ? walletOf(row) : otherPayer(source, row.method)) ?? (paid && (paid.method ?? (item.mail ? payee(item.mail.counterparty).method : null))),
      originalCurrency: row.card?.originalCurrency ?? null,
      originalAmountCents: row.card?.originalCents === undefined ? null : BigInt(row.card.originalCents),
      kind: projected.kind, state: projected.state, reason: projected.reason,
      category: projected.category, effectiveAt: row.date,
      amountCents: BigInt(projected.kind === 'transfer' && projected.legs.length ? projected.legs[1].cents : row.cents),
      counterparty: paid?.name ?? row.counterparty, description: paid?.name ?? row.description, merchantRef: row.merchantRef || null, currency,
    }
    if (exists) {
      await db.transaction.update({ where: { id }, data })
      oldPostings.push(id, `${id}:fee`)
      oldFees.push(`${id}:fee`)
    } else {
      transactions.push({ id, sourceRecordId: item.id, ...data })
    }
    for (const leg of projected.legs) addPosting(id, projected.kind === 'transfer' ? row.card?.postedAt ?? row.date : row.date, leg, currency)
    if (projected.fee) {
      const feeId = `${id}:fee`
      fees.push({ ...data, id: feeId, kind: 'fee', amountCents: BigInt(-projected.fee.cents), category: '手续费', parentId: id })
      addPosting(feeId, row.date, projected.fee, currency)
    }
  }
  for (const list of chunks([...accounts.values()])) {
    const existing = new Set((await db.account.findMany({
      where: { id: { in: list.map(account => account.id) } }, take: list.length, select: { id: true },
    })).map(account => account.id))
    const fresh = list.filter(account => !existing.has(account.id))
    if (fresh.length) await db.account.createMany({ data: fresh })
    const upgrades = list.filter(account => existing.has(account.id) && account.kind === 'liability')
    if (upgrades.length) await db.account.updateMany({
      where: { id: { in: upgrades.map(account => account.id) }, kind: 'bank' }, data: { kind: 'liability' },
    })
  }
  for (const list of chunks(oldPostings)) await db.posting.deleteMany({ where: { transactionId: { in: list } } })
  for (const list of chunks(oldFees)) await db.transaction.deleteMany({ where: { id: { in: list } } })
  for (const list of chunks(transactions)) await db.transaction.createMany({ data: list })
  for (const list of chunks(fees)) await db.transaction.createMany({ data: list })
  for (const list of chunks(postings)) await db.posting.createMany({ data: list })
  for (const item of affected) {
    if ((item.parent ?? null) !== item.previousParent) {
      await db.transaction.update({ where: { id: item.txId }, data: { parentId: item.parent ?? null } })
    }
  }
  if (source === 'alipay' && login) await nameCredit(db, login)
  return [...affected.map(item => item.txId!), ...new Set([...oldFees, ...fees.map(fee => fee.id)])]
}
