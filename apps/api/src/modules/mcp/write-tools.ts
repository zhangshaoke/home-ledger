import { HttpException, NotFoundException } from '@nestjs/common'
import type { AccountGroupKey, AccountMode, InboxItem, RuleInput, SecurityType } from '@ledger/shared'
import * as z from 'zod/v4'
import type { Account } from '../../generated/client'
import { rebuildRows } from '../../ingest/ledger'
import { sourceName } from '../../ingest/providers/index'
import type { Services } from '../../services'
import { categoryKind, loanPrincipal, nodes } from '../categories/taxonomy'
import { transactionViews, visibleId } from '../categories/transaction-view'
import { hiddenIds, requireVisible } from '../hidden/hidden'
import { addedPrefix, isAdded } from '../matching/added'
import { saveCorrection } from '../matching/corrections'
import { matchWrite } from '../matching/matching'
import { accountLabel, withPeople } from '../../ingest/people'
import { groupNames, groupOf, MetricsService, shanghaiToday } from '../metrics/metrics.service'
import type { Caller } from './access'
import { names, paymentEvidence, plain, yuan } from './answers'
import type { Changes, Fields, Work } from './changes'
import { accountNamed, badRequest, categoryNamed, currentMonth } from './common'
import { findPayment, isPastDay, paymentRows, shortId } from './evidence'

export interface WriteTool {
  name: string; title: string; description: string; input: z.ZodObject
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false }
  answer: (input: Record<string, unknown>) => Promise<{ value: object } | { problem: string }>
}

const reason = z.string().trim().min(4).max(500).describe('Why, in one or two sentences for the user, in their language: what shows that this is right. The user reads it on the page.')
const dryRun = z.boolean().default(false).describe('true: answer what would change and write nothing. Do this first.')
const common = {
  reason,
  run: z.string().regex(/^[\w.:-]{3,60}$/, 'Use 3 to 60 letters, digits and . : _ -').describe('Your name for this round of work, for example check-2026-12. Use the same in all its calls, so that the user can undo the round as a whole.'),
  request_key: z.string().regex(/^[\w.:-]{8,100}$/, 'Use 8 to 100 letters, digits and . : _ -').describe('A new key for every change. Send the same key again when a call got no answer: it is written only once. The dry run uses the key of the real call.'),
  dry_run: dryRun,
}
const paymentRef = z.string().min(1).max(200)
const accountRef = z.string().min(1).max(128).describe('Account name or id from list_accounts.')
const categoryRef = z.string().min(1).max(20).describe('Category or subcategory name as on the page, for example 外卖.')
const positive = z.string().regex(/^\d{1,11}(?:\.\d{1,2})?$/, 'Use a positive amount in yuan such as 1234.56').refine(value => Number(value) > 0, 'The amount must be more than zero')
const orZero = z.string().regex(/^\d{1,11}(?:\.\d{1,2})?$/, 'Use an amount in yuan such as 1234.56')
const signed = z.string().regex(/^-?\d{1,11}(?:\.\d{1,2})?$/, 'Use an amount in yuan such as -1234.56')
const merchantName = z.string().trim().min(1).max(100).refine(value => !/[\p{Cc}\p{Cf}]/u.test(value), 'Use one line of plain text')
const noteText = z.string().trim().min(1).max(500)
const day = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')

/** Whole cents without a detour through a floating point number. */
export function toCents(amount: string) {
  const [, minus, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount)!
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return minus && cents ? -cents : cents
}

const paymentTypes = { expense: 'expense', income: 'income', refund: 'refund', transfer: 'transfer', card_repayment: 'transfer', loan_principal: 'expense' } as const
type PaymentType = keyof typeof paymentTypes
const typeNames: Record<PaymentType, string> = { expense: '支出', income: '收入', refund: '退款', transfer: '转账', card_repayment: '信用卡还款', loan_principal: '还贷款本金' }
const kindTitles: Record<string, string> = { expense: '支出', fee: '手续费', income: '收入', refund: '退款', transfer: '转账' }
/** A loan is set up on the page only. */
const groupKeys = (Object.keys(groupNames) as AccountGroupKey[]).filter(key => key !== 'loan') as [AccountGroupKey, ...AccountGroupKey[]]
const modeNames: Record<AccountMode, string> = { auto: '自动', semi: '半自动', manual: '手动' }
const money = (cents: number | bigint) => `¥${yuan(Number(cents))}`

/** The short messages of the services are written for the page, which cannot send most of these mistakes. */
const sentences: Record<string, string> = {
  'Not Found': 'It does not exist any more. Read the list again and use an id from there.',
  'Invalid transaction category': 'This category does not fit the type of the payment.',
  'Invalid category rule': 'The rule is not valid. Check field, match, value and category.',
  'These transactions are no longer eligible to merge': 'These two cannot be one payment: copies come from different sources, have the same type and amount on the same account and are at most a few days apart.',
  'No match to undo': 'These two are not merged. get_transaction shows the copies of a payment.',
  'A row of a bank statement was charged': 'This row is on a bank statement, so it was charged. It cannot be marked as not charged.',
  'Choose the transfer counterpart': 'This is a transfer. Give its other account instead, or outside_account when that account is not in the books.',
  'Invalid transfer counterpart': 'Both accounts of this transfer are known already, or the account is already one side of it.',
  'Invalid original transaction': 'The purchase must be a booked expense in the same currency, not later than the refund.',
  'Invalid trade shares or cash': 'Shares or amounts do not fit the type of the trade: a dividend has no shares, a buy or sale has positive shares, and a fee is not above the amount.',
  'Cash event already linked or its cash legs do not match the trade': 'The payment is linked to another trade or its amount does not fit: for a purchase the payment is amount plus fee, for a sale amount minus fee.',
  'Repayment day requires a credit account': 'Only a credit account has a repayment day.',
  'The match candidates changed': 'The question changed meanwhile. Read list_open_questions again.',
  'Invalid inbox action': 'The value does not fit the action. For a category take one of the same type as the payments, spending or income.',
  'Invalid unresolved action': 'This action does not fit the question. Use one of its actions.',
}

const labelOf = async (s: Services, account: Account) => accountLabel((await withPeople(s.db, [account]))[0])
async function accountOf(s: Services, name: string) {
  const account = accountNamed({ accounts: await withPeople(s.db, await s.db.account.findMany({ orderBy: { id: 'asc' } })) }, name)
  if (groupOf(account) === 'loan') throw badRequest(`${plain(accountLabel(account))} is a loan (贷款). Only the user can change it, on the page under 账户.`)
  return account
}

/** The visible payment with what a person would notice about it. */
async function paymentFields(s: Services, id: string, masked: boolean): Promise<Fields> {
  const root = await visibleId(s.db, id)
  if (!root || (await hiddenIds(s.db)).has(root)) return {}
  const [entry] = await transactionViews(s.db, [root])
  const { merchant } = masked ? names(entry, (await paymentEvidence(s.db, [root])).get(root)!, new Set()) : { merchant: entry.counterparty || entry.description }
  const from = [...new Set(entry.postings.map(leg => accountLabel(leg.account)))].join(entry.kind === 'transfer' ? ' → ' : '、')
  const parent = entry.kind === 'refund' ? await s.db.transaction.findUnique({ where: { id: root }, select: { parent: { select: { counterparty: true, effectiveAt: true } } } }) : null
  return {
    日期: entry.effectiveAt.slice(0, 10), 商户: merchant, 类型: entry.categoryId === loanPrincipal ? '还贷款本金' : kindTitles[entry.kind] ?? entry.kind,
    金额: entry.currency === 'CNY' ? money(entry.amountCents) : `${entry.currency} ${yuan(entry.amountCents)}`, 账户: from || null, 分类: entry.categoryName, 备注: entry.note && masked ? plain(entry.note) : entry.note,
    状态: entry.state === 'posted' ? '已入账' : entry.state === 'voided' ? '未发生' : '待核对',
    合并的记录: entry.mergedCopies.map(copy => `${copy.effectiveAt.slice(0, 10)} ${isAdded(copy.id) ? 'AI 补记' : sourceName(copy.channel) ?? copy.channel}`).join('、') || null,
    ...(parent?.parent && { 原消费: masked ? parent.parent.effectiveAt.slice(0, 10) : `${parent.parent.effectiveAt.slice(0, 10)} ${parent.parent.counterparty}` }),
  }
}

/** The payment as in list_transactions. null when it is not in the books, or not for the model. */
async function shownPayment(s: Services, id: string) {
  const root = await visibleId(s.db, id)
  if (!root || (await hiddenIds(s.db)).has(root)) return null
  return (await paymentRows(s.db, await new MetricsService(s.db).read(), [root])).get(root)!.row
}

function categoryFor(name: string, kind: string) {
  const node = categoryNamed(name)
  if (node.id === loanPrincipal ? kind !== 'expense' : node.kind !== categoryKind(kind)) {
    const fits = [...nodes.values()].filter(item => item.kind === categoryKind(kind) && item.root.id === item.id).map(item => item.name).join('、')
    throw badRequest(`${node.name} does not fit a payment of the type ${kind}. Possible: ${fits} and their subcategories${kind === 'expense' ? ', or 还贷款本金' : ''}.`)
  }
  return node
}

type AddedInput = { type: PaymentType; date: string; amount: string; account: string; to_account?: string | null; merchant?: string; refund_of?: string | null }

async function checkedPayment(s: Services, { type, date, amount, account: accountName, to_account: target, merchant, refund_of: refundOf }: AddedInput) {
  const kind = paymentTypes[type]
  const usable = async (name: string) => {
    const account = await accountOf(s, name)
    if (groupOf(account) === 'invest') throw badRequest(`${plain(accountLabel(account))} is an investment account. Record its trades with add_trade.`)
    if (account.currency !== 'CNY') throw badRequest(`${plain(accountLabel(account))} is kept in ${account.currency}. Only payments in yuan can be added.`)
    return account
  }
  const from = await usable(accountName)
  const to = target ? await usable(target) : null
  if (kind === 'transfer' && !to) throw badRequest('A transfer needs to_account, the account that receives the money.')
  if (kind !== 'transfer' && to) throw badRequest('Only a transfer or a card repayment has to_account.')
  if (to && to.id === from.id) throw badRequest('account and to_account must differ.')
  if (type === 'card_repayment' && groupOf(to!) !== 'credit') throw badRequest('to_account of a card repayment must be a credit account (信用账户).')
  if (kind !== 'transfer' && !merchant) throw badRequest('Give the merchant or payer as "merchant".')
  if (refundOf && type !== 'refund') throw badRequest('Only a refund has refund_of.')
  let parentId: string | null = null
  if (refundOf) {
    const { root } = await findPayment(s.db, refundOf)
    const parent = await s.db.transaction.findUniqueOrThrow({ where: { id: root } })
    if (parent.kind !== 'expense' || parent.state !== 'posted' || parent.currency !== 'CNY' || parent.effectiveAt.slice(0, 10) > date) throw badRequest(sentences['Invalid original transaction'])
    parentId = root
  }
  const cents = BigInt(toCents(amount))
  const legs: [Account, bigint][] = to ? [[from, -cents], [to, cents]] : [[from, kind === 'expense' ? -cents : cents]]
  return {
    row: { kind, state: 'posted', reason: kind === 'refund' && !parentId ? 'unlinked_refund' : null, effectiveAt: date, amountCents: cents, currency: 'CNY', counterparty: merchant ?? typeNames[type], description: '', parentId },
    legs: legs.map(([account, amountCents], i) => ({ part: i + 1, accountId: account.id, amountCents, currency: 'CNY', effectiveAt: date })),
  }
}

const postings = (id: string, legs: Awaited<ReturnType<typeof checkedPayment>>['legs']) => legs.map(({ part, ...leg }) => ({ id: `${id}:${part}`, transactionId: id, ...leg }))

/** What became of an added payment: it stands alone, or a row of a file is the same payment already. */
async function outcome(s: Services, id: string) {
  const root = await visibleId(s.db, id)
  const payment = await shownPayment(s, id)
  return { payment, ...(payment && root !== id && { already_in_the_files: 'A file already has this payment, so it counts once, as the row shown here. If it really is another payment, call separate_payments with this id and the copy that is marked AI 补记 in get_transaction.' }) }
}

/** The added payment itself. Once a file brought the real row, that one has to be corrected. */
async function addedPayment(s: Services, reference: string) {
  const { id, root } = await findPayment(s.db, reference)
  if (!isAdded(id)) throw badRequest('This payment comes from a file. Use correct_payment, or edit_payment for category and note.')
  if (id !== root) throw badRequest(`A file has brought the real row ${shortId(root)}, which counts instead. Correct that one with correct_payment.`)
  return s.db.transaction.findUniqueOrThrow({ where: { id }, include: { postings: { orderBy: { id: 'asc' } } } })
}

async function correct(s: Services, root: string, action: string, value?: string) {
  await matchWrite(s.db, s.pipeline, async tx => {
    // From the row as the file has it, so that a second correction does not build on the first.
    const ids = await rebuildRows(tx, [root])
    await saveCorrection(tx, root, { action, value })
    return [root, ...ids]
  })
}

async function holdingOf(s: Services, id: string) {
  const holding = await s.db.holding.findUnique({ where: { id }, include: { security: true, account: true } })
  if (!holding) throw new NotFoundException('Unknown holding_id. Take it from get_investments.')
  return holding
}
const holdingFields = (s: Services, id: () => string | null) => async (): Promise<Fields> => {
  const key = id()
  const holding = key && await s.db.holding.findUnique({ where: { id: key }, include: { security: true, account: true } })
  if (!holding) return {}
  const trades = await s.investments.listTrades(holding.id)
  const view = (await s.investments.holdingsAt(shanghaiToday())).find(item => item.id === holding.id)
  return { 持仓: holding.security.name, 账户: await labelOf(s, holding.account), 份额: view?.shares ?? null, 交易笔数: String(trades.length) }
}
const chargeFields = (s: Services, id: () => string | null) => async (): Promise<Fields> => {
  const key = id()
  const charge = key && (await s.recurring.list()).find(item => item.id === key)
  if (!charge) return {}
  const account = charge.accountId && await s.db.account.findUnique({ where: { id: charge.accountId } })
  return { 名称: charge.name, 金额: `${charge.currency === 'CNY' ? '¥' : charge.currency + ' '}${yuan(charge.amountCents)}`, 周期: charge.cycle === 'monthly' ? '每月' : '每年', 下次日期: charge.nextDate,
    账户: account ? await labelOf(s, account) : null, 分类: nodes.get(charge.categoryId ?? '')?.name ?? null }
}
const accountFields = (s: Services, id: () => string | null) => async (): Promise<Fields> => {
  const key = id()
  const account = key && await s.db.account.findUnique({ where: { id: key } })
  return account ? { 名称: await labelOf(s, account), 分组: groupNames[groupOf(account)], 更新方式: modeNames[account.mode as AccountMode], 机构: account.institution, 尾号: account.last4, 币种: account.currency, 还款日: account.repaymentDay === null ? null : `${account.repaymentDay} 日` } : {}
}

/** Every tool that changes something. A token that may only look never gets to see them. */
export function writeTools(changes: Changes, caller: Caller): WriteTool[] {
  const tools: WriteTool[] = []
  const answering = async (work: () => Promise<object>) => {
    try {
      return { value: await work() }
    } catch (error) {
      // Other messages can contain values from the ledger.
      if (!(error instanceof HttpException)) return { problem: 'The ledger could not do this, and nothing was written. Try again once, then tell the user.' }
      return { problem: `${sentences[error.message] ?? error.message} Nothing was written.` }
    }
  }

  /** adds: the tool only ever adds something. All tools are idempotent, because a request_key is written once. */
  function tool<Shape extends z.ZodRawShape>(name: string, title: string, description: string, adds: boolean, shape: Shape,
    prepare: (services: Services, input: z.output<z.ZodObject<Shape>>, id: string) => Promise<Work>) {
    tools.push({ name, title, description, input: z.strictObject({ ...shape, ...common }), annotations: { readOnlyHint: false, destructiveHint: !adds, idempotentHint: true, openWorldHint: false },
      answer: input => answering(() => changes.run(caller, name, input as Parameters<Changes['run']>[2], (services, id) => prepare(services, input as z.output<z.ZodObject<Shape>>, id))) })
  }

  tool('edit_payment', 'Category and note of a payment',
    'Sets the category or the note of one payment, or both. As on the page, a category for a merchant that the ledger had guessed is learned for its other payments. The category 还贷款本金 turns an expense into a repayment of loan principal, which is no spending. null clears.',
    false, { id: paymentRef.describe('id from list_transactions.'), category: categoryRef.nullable().optional(), note: noteText.nullable().optional() },
    async (s, { id, category, note }) => {
      if (category === undefined && note === undefined) throw badRequest('Give a category or a note.')
      const { root } = await findPayment(s.db, id)
      const row = await s.db.transaction.findUniqueOrThrow({ where: { id: root } })
      const categoryId = category == null ? category : categoryFor(category, row.kind === 'refund' ? 'expense' : row.kind).id
      return { view: masked => paymentFields(s, root, masked), apply: async () => {
        const same = note === undefined || note === ((await transactionViews(s.db, [root]))[0].note)
        if (categoryId !== undefined || !same) await s.categories.patch(root, { ...(categoryId !== undefined && { categoryId }), ...(!same && { note }) })
        return { title: `修改 {} 的${[category !== undefined && '分类', note !== undefined && '备注'].filter(Boolean).join('和')}`, payment: root, answer: { payment: await shownPayment(s, root) } }
      } }
    })

  const ruleFields = (s: Services, id: () => string | null) => async (masked: boolean): Promise<Fields> => {
    const key = id()
    const rule = key && (await s.categories.rules(currentMonth())).find(item => item.id === key)
    return rule ? { 字段: { counterparty: '商户', description: '说明', channel: '来源', currency: '币种' }[rule.field], 条件: { equals: '等于', contains: '包含', regex: '正则' }[rule.op],
      内容: masked ? plain(rule.value) : rule.value, 归入: rule.categoryName, 优先级: String(rule.priority) } : {}
  }
  const ruleOf = async (s: Services, id: string) => {
    // A rule that names a hidden merchant is not in this list.
    const rule = (await s.categories.rules(currentMonth())).find(item => item.id === id)
    if (!rule) throw new NotFoundException('Unknown rule_id. Take it from list_category_rules.')
    return rule
  }
  tool('save_category_rule', 'Create or change a category rule',
    'A rule gives every payment it fits its category, also past ones, except those the owner classified one by one. With rule_id an existing rule is changed. Look at the effects in the dry run: a short word can fit too much.',
    false, {
      rule_id: z.string().min(1).max(100).optional().describe('From list_category_rules, to change that rule.'),
      match: z.enum(['equals', 'contains']).describe('contains takes several words separated by 、'), value: z.string().trim().min(1).max(256).describe('The merchant as in the statements, or a part of it.'),
      category: categoryRef, priority: z.int().min(0).max(1_000_000).optional().describe('The lowest number wins. Default 100.'),
    },
    async (s, { rule_id: ruleId, match, value, category, priority }) => {
      const node = categoryNamed(category)
      if (node.id === loanPrincipal) throw badRequest('还贷款本金 is chosen for single payments only. Use edit_payment.')
      if (ruleId) await ruleOf(s, ruleId)
      let saved: string | null = ruleId ?? null
      const view = ruleFields(s, () => saved)
      return { view, apply: async () => {
        const input: Partial<RuleInput> = { field: 'counterparty', op: match, value, categoryId: node.id, ...(priority !== undefined && { priority }) }
        const rule = await s.categories.rule(input, currentMonth(), ruleId)
        saved = rule.id
        return { title: `${ruleId ? '修改' : '新增'}分类规则：归入${node.name}`, answer: { rows_this_month: rule.monthHits }, created: { rule_id: rule.id } }
      } }
    })
  tool('remove_category_rule', 'Remove a category rule', 'Removes a rule. Payments it decided fall back to other rules or lose their category. Can be undone.', false,
    { rule_id: z.string().min(1).max(100).describe('From list_category_rules.') },
    async (s, { rule_id: id }) => {
      const rule = await ruleOf(s, id)
      return { view: ruleFields(s, () => id), apply: async () => { await s.categories.deleteRule(id); return { title: `删除分类规则：归入${rule.categoryName}` } } }
    })

  const paymentShape = {
    type: z.enum(Object.keys(paymentTypes) as [PaymentType, ...PaymentType[]]).describe('card_repayment: from a bank account or wallet to a credit card. loan_principal: the part of a loan payment that pays back the loan.'),
    date: isPastDay.describe('Day of the payment, YYYY-MM-DD.'), amount: positive.describe('Positive amount in yuan. The type says the direction.'),
    account: accountRef.describe('The account that pays, or receives an income or refund.'), to_account: accountRef.nullable().optional().describe('Only for transfer and card_repayment: the account that receives the money.'),
    merchant: merchantName.optional().describe('Merchant or payer as a statement would print it. Not needed for transfers.'),
    refund_of: paymentRef.nullable().optional().describe('Only for a refund: id of the purchase.'),
  }
  tool('add_payment', 'Add a payment that no file has',
    'Adds one payment by hand. It is marked AI 补记 on the page. Only with evidence from two independent sides, never to make a balance fit. When a bill or export brings the real row, before or after this, that row counts and this one joins it: the money counts once, category and note stay. For a payment inside a period that a file covers, look for the row in that file first.',
    true, { ...paymentShape, category: categoryRef.optional(), note: noteText.optional() },
    async (s, input, seed) => {
      const id = addedPrefix + seed
      const { row, legs } = await checkedPayment(s, input)
      if (input.category && row.parentId) throw badRequest('A refund with refund_of has the category of its purchase. Leave category out.')
      const category = input.type === 'loan_principal' ? nodes.get(loanPrincipal)! : input.category ? categoryFor(input.category, row.kind === 'refund' ? 'expense' : row.kind) : null
      return { view: masked => paymentFields(s, id, masked), apply: async () => {
        await s.db.transaction.create({ data: { id, ...row } })
        await s.db.posting.createMany({ data: postings(id, legs) })
        if (input.note) await s.categories.patch(id, { note: input.note })
        if (category) await s.categories.setCategory(s.db, [id], category.id)
        await s.pipeline.run(s.db, [id])
        return { title: `补记${typeNames[input.type]} ${money(row.amountCents)}${input.merchant ? ' · {}' : ''}`, payment: id, answer: await outcome(s, id) }
      } }
    })
  tool('change_added_payment', 'Change a payment added by hand',
    'Changes a payment that is marked AI 补记 and that no file has brought yet. Give only what changes. For payments from files use correct_payment.',
    false, Object.fromEntries(Object.entries({ id: paymentRef.describe('id of the added payment.'), ...paymentShape }).map(([key, value]) => [key, key === 'id' ? value : value.optional()])) as {
      id: typeof paymentRef; type: z.ZodOptional<typeof paymentShape.type>; date: z.ZodOptional<typeof paymentShape.date>; amount: z.ZodOptional<typeof paymentShape.amount>; account: z.ZodOptional<typeof paymentShape.account>
      to_account: typeof paymentShape.to_account; merchant: typeof paymentShape.merchant; refund_of: typeof paymentShape.refund_of
    },
    async (s, { id: reference, ...input }) => {
      const old = await addedPayment(s, reference)
      const { id } = old
      const principal = (await transactionViews(s.db, [id]))[0].categoryId === loanPrincipal
      const type = input.type ?? (principal ? 'loan_principal' : old.kind as PaymentType)
      const [from, to] = old.postings
      const transfer = paymentTypes[type] === 'transfer'
      const { row, legs } = await checkedPayment(s, {
        type, date: input.date ?? old.effectiveAt, amount: input.amount ?? yuan(Number(old.amountCents)), account: input.account ?? from.accountId, to_account: input.to_account ?? (transfer ? to?.accountId : null),
        merchant: input.merchant ?? old.counterparty, refund_of: input.refund_of === undefined && type === 'refund' ? old.parentId : input.refund_of,
      })
      return { view: masked => paymentFields(s, id, masked), apply: async () => {
        await s.db.posting.deleteMany({ where: { transactionId: id } })
        await s.db.transaction.update({ where: { id }, data: row })
        await s.db.posting.createMany({ data: postings(id, legs) })
        if ((type === 'loan_principal') !== principal || row.kind !== old.kind) {
          // A category of another type does not fit any more.
          await s.db.transactionAnnotation.updateMany({ where: { transactionId: id }, data: { categoryId: null, userCategory: false, categoryEditedAt: null } })
          if (type === 'loan_principal') await s.categories.setCategory(s.db, [id], loanPrincipal)
        }
        await s.pipeline.run(s.db, [id])
        return { title: '修改补记的 {}', payment: id, answer: await outcome(s, id) }
      } }
    })
  tool('remove_added_payment', 'Take back a payment added by hand', 'Takes back a payment that is marked AI 补记. Payments from files can never be removed. Can be undone.', false,
    { id: paymentRef.describe('id of the added payment.') },
    async (s, { id: reference }) => {
      const { id } = await addedPayment(s, reference)
      if (await s.db.transaction.count({ where: { parentId: id } })) throw badRequest('A refund is linked to this payment. Change that refund first.')
      return { view: masked => paymentFields(s, id, masked), apply: async () => {
        await s.db.posting.deleteMany({ where: { transactionId: id } })
        await s.db.transactionAnnotation.deleteMany({ where: { transactionId: id } })
        await s.db.classification.deleteMany({ where: { transactionId: id } })
        await s.db.matchDecision.deleteMany({ where: { loserId: id } })
        await s.db.transaction.delete({ where: { id } })
        await s.pipeline.run(s.db, [id])
        return { title: '收回补记的 {}', payment: id }
      } }
    })

  tool('correct_payment', 'Correct a payment from a file',
    'Says about one payment what its file does not: that it was charged or not charged, which account of the books paid it or is the other side of the transfer, or that the other account is not in the books. To turn an expense into a repayment of loan principal, use edit_payment with the category 还贷款本金.',
    false, { id: paymentRef.describe('id from list_transactions.'), correction: z.enum(['charged', 'not_charged', 'account', 'outside_account']), account: accountRef.optional().describe('Only with correction = account.') },
    async (s, { id: reference, correction, account }) => {
      const { root } = await findPayment(s.db, reference)
      if (isAdded(root)) throw badRequest('This payment was added by hand. Use change_added_payment or remove_added_payment.')
      if ((correction === 'account') !== (account !== undefined)) throw badRequest('Give "account" exactly when correction is account.')
      const chosen = account === undefined ? undefined : await accountOf(s, account)
      return { view: masked => paymentFields(s, root, masked), apply: async () => {
        await correct(s, root, { charged: 'captured', not_charged: 'not_charged', account: 'funding_account', outside_account: 'outside_account' }[correction], chosen?.id)
        return { title: `{} ${{ charged: '标为已扣款', not_charged: '标为未扣款', account: `的账户改为 ${chosen && accountLabel(chosen)}`, outside_account: '的对方账户不在账本里' }[correction]}`, payment: root, answer: { payment: await shownPayment(s, root) } }
      } }
    })
  tool('link_refund', 'Link a refund to its purchase', 'The refund then has the category of the purchase.', false,
    { refund_id: paymentRef, purchase_id: paymentRef },
    async (s, { refund_id: refund, purchase_id: purchase }) => {
      const [{ root }, { root: parentId }] = [await findPayment(s.db, refund), await findPayment(s.db, purchase)]
      const [row, parent] = [await s.db.transaction.findUniqueOrThrow({ where: { id: root } }), await s.db.transaction.findUniqueOrThrow({ where: { id: parentId } })]
      if (row.kind !== 'refund') throw badRequest('refund_id is no refund.')
      if (parent.kind !== 'expense' || parent.state !== 'posted' || parent.currency !== row.currency || parent.effectiveAt.slice(0, 10) > row.effectiveAt.slice(0, 10)) throw badRequest(sentences['Invalid original transaction'])
      return { view: masked => paymentFields(s, root, masked), apply: async () => {
        if (isAdded(root)) {
          await s.db.transaction.update({ where: { id: root }, data: { parentId, reason: null } })
          await s.pipeline.run(s.db, [root])
        } else await correct(s, root, 'link_refund', parentId)
        return { title: '关联 {} 的退款和原消费', payment: root, answer: { payment: await shownPayment(s, root) } }
      } }
    })
  tool('merge_payments', 'Merge two copies of one payment', 'Two rows from different sources are the same payment. It then counts once. The ledger decides which row stays visible, the other stays as a copy.', false,
    { id: paymentRef, other_id: paymentRef },
    async (s, { id, other_id: other }) => {
      const [{ root }, { root: second }] = [await findPayment(s.db, id), await findPayment(s.db, other)]
      if (root === second) throw badRequest('These two are one payment already.')
      if (isAdded(root) || isAdded(second)) throw badRequest('A payment marked AI 补记 joins its real row by itself when type, amount and account are the same and the days are close. Correct it with change_added_payment, or take it back with remove_added_payment.')
      return { view: masked => paymentFields(s, root, masked), apply: async () => {
        await matchWrite(s.db, s.pipeline, tx => s.matching.confirm(tx, root, second)).catch(error => {
          // Rows that are no candidates at all, such as an income, are missing for the matching.
          throw error instanceof NotFoundException ? badRequest(sentences['These transactions are no longer eligible to merge']) : error
        })
        return { title: '合并 {} 的两条记录', payment: root, answer: { payment: await shownPayment(s, root) } }
      } }
    })
  tool('separate_payments', 'Separate two merged payments', 'The copy is a payment of its own and counts again. The ledger does not merge the two again by itself.', false,
    { id: paymentRef.describe('The visible payment.'), copy_id: paymentRef.describe('The copy, from get_transaction.') },
    async (s, { id, copy_id: copy }) => {
      const [{ root }, { id: other, root: same }] = [await findPayment(s.db, id), await findPayment(s.db, copy)]
      if (root !== same || other === root) throw badRequest(sentences['No match to undo'])
      return { view: masked => paymentFields(s, root, masked), apply: async () => {
        await matchWrite(s.db, s.pipeline, tx => s.matching.undo(tx, root, other))
        return { title: '拆开 {} 的两条记录', payment: root, answer: { payment: await shownPayment(s, root), separated: await shownPayment(s, other) } }
      } }
    })

  const balanceFields = (s: Services, account: Account, date: string) => async (): Promise<Fields> => {
    const known = await s.db.balanceSnapshot.findMany({ where: { accountId: account.id, effectiveAt: { startsWith: date } }, orderBy: { effectiveAt: 'desc' }, take: 1 })
    return { 账户: await labelOf(s, account), 日期: date, 余额: known[0] ? money(known[0].balanceCents) : null, 差额: known[0]?.acknowledged ? '已接受' : null }
  }
  tool('enter_balance', 'Enter a real balance',
    'Records what the bank, card or app really showed at the end of a day. Money the owner has is positive, so debt on a card is negative. It replaces a balance of the same day. Only a figure that the user or a statement gave, never a computed one.',
    false, { account: accountRef, date: isPastDay, balance: signed.describe('Balance in the currency of the account, for example -1234.56 for debt.') },
    async (s, { account: name, date, balance }) => {
      const account = await accountOf(s, name)
      return { view: balanceFields(s, account, date), apply: async () => {
        const { computedCents, differenceCents } = await s.accounts.snapshot(account.id, { date, balanceCents: toCents(balance) })
        return { title: `填写 ${accountLabel(account)} ${date} 的余额`, account: account.id, answer: { worked_out_balance: computedCents === null ? null : yuan(computedCents), difference: differenceCents === null ? null : yuan(differenceCents) } }
      } }
    })
  tool('accept_difference', 'Accept the difference of a balance', 'The balance of that day is right although the rows give another one, and the question about it goes away. The difference stays in the books as an adjustment. Only when the user agrees.', false,
    { account: accountRef, date: day.describe('Day of the known balance, from explain_balance.') },
    async (s, { account: name, date }) => {
      const account = await accountOf(s, name)
      const question = (await s.db.balanceSnapshot.findMany({ where: { accountId: account.id, effectiveAt: { startsWith: date }, acknowledged: false } }))[0]
      if (!question) throw badRequest('There is no balance on this day whose difference is open. explain_balance shows the known balances.')
      return { view: balanceFields(s, account, date), apply: async () => {
        await partFor(s, 'balance_gap').act('balance_gap:' + question.id, { action: 'acknowledge' })
        return { title: `接受 ${accountLabel(account)} ${date} 的余额差额`, account: account.id }
      } }
    })

  const partFor = (s: Services, type: string) => s.inbox.find(part => part.types.some(item => item === type))!
  tool('answer_open_question', 'Answer a question of 待处理',
    'Answers one entry of list_open_questions with one of its actions. An answer about a merchant or a group applies to all payments of the entry. known on a top_up only puts the reminder away until the balance runs low again after the next top-up.',
    false, { question_id: z.string().min(3).max(300), action: z.string().min(1).max(256).describe('One of the actions of the question.'), value: z.string().min(1).max(200).optional().describe('What the action asks for: account, category name, payment id or amount.') },
    async (s, { question_id: questionId, action, value }) => {
      const type = questionId.slice(0, questionId.indexOf(':'))
      if (type.startsWith('loan_')) throw badRequest('Only the user can answer a question about a loan, on the page under 待处理.')
      const unknown = new NotFoundException('This question is not open any more. Read list_open_questions again.')
      if (!['match', 'unresolved', 'uncategorized', 'balance_gap', 'foreign_liability', 'trade_link', 'top_up'].includes(type)) throw unknown
      const part = partFor(s, type)
      const item: InboxItem | undefined = (await part.list()).find(item => item.id === questionId)
      if (!item) throw unknown
      const chosen = item.actions.find(option => option.id.replace(/^(confirm:)(.+)$/, (_, start: string, id: string) => start + shortId(id)) === action)
      if (!chosen) throw badRequest(`Unknown action. Possible: ${item.actions.map(option => option.id.replace(/^(confirm:)(.+)$/, (_, start: string, id: string) => start + shortId(id))).join(', ')}.`)
      if ((chosen.input === 'none') === (value !== undefined)) throw badRequest(chosen.input === 'none' ? 'This action takes no value.' : `This action needs a value: ${{ account: 'an account', category: 'a category name', transaction: 'a payment id', cny_amount: 'an amount in yuan', text: 'a text' }[chosen.input]}.`)
      const resolved = value === undefined ? undefined : chosen.input === 'account' ? (await accountOf(s, value)).id : chosen.input === 'category' ? categoryNamed(value).id
        : chosen.input === 'transaction' ? (await findPayment(s.db, value)).root : String(toCents(signed.safeParse(value).data ?? (() => { throw badRequest('Use an amount in yuan such as 1234.56.') })()))
      const first = item.transactions[0]?.id
      const account = item.accountId ? await s.db.account.findUnique({ where: { id: item.accountId } }) : null
      const count = item.transactions.length
      const reminder = async (): Promise<Fields> => ({ 提醒: item.title, 状态: (await part.list()).some(open => open.id === questionId) ? '待处理' : '知道了' })
      return { view: masked => type === 'top_up' ? reminder() : first ? paymentFields(s, first, masked) : account ? balanceFields(s, account, item.createdAt.slice(0, 10))() : Promise.resolve({}), apply: async () => {
        await part.act(questionId, { action: chosen.id, ...(resolved !== undefined && { value: resolved }) })
        const label = type === 'match' ? '确认匹配' : chosen.label
        return { title: `处理待办：${label}${first ? ' · {}' : account ? ` · ${await labelOf(s, account)}` : type === 'top_up' ? ` · ${item.title}` : ''}${count > 1 ? ` 等 ${count} 笔` : ''}`, ...(first ? { payment: first } : { account: account?.id }), answer: { payments_answered: count } }
      } }
    })

  tool('create_account', 'Create an account', 'Creates an account that the files do not bring by themselves, for example cash or another bank. A loan is set up by the user on the page under 账户, 记贷款. Look at list_accounts first. Then enter its balance.', true,
    {
      name: merchantName, group: z.enum(groupKeys).describe(groupKeys.map(key => `${key} ${groupNames[key]}`).join(', ')),
      mode: z.enum(['auto', 'semi', 'manual']).default('manual').describe('manual: the balance is only what is typed in, rows do not change it. auto and semi: rows change it.'),
      institution: merchantName.optional(), last4: z.string().regex(/^\d{4}$/, 'Use four digits').optional(), currency: z.string().regex(/^[A-Z]{3}$/).default('CNY'), repayment_day: z.int().min(1).max(31).optional().describe('Only for a credit account.'),
    },
    async (s, { name, group, mode, institution, last4, currency, repayment_day: repaymentDay }) => {
      if (await s.db.account.count({ where: { name } })) throw badRequest('An account with this name exists. Use another name, or change that account.')
      let id: string | null = null
      return { view: accountFields(s, () => id), apply: async () => {
        const account = await s.accounts.write({ name, group, mode, institution, last4, currency, repaymentDay })
        id = account.id
        return { title: `新建账户 ${name}`, account: id, created: { account_id: id } }
      } }
    })
  tool('change_account', 'Change an account', 'Changes name, mode or repayment day of an account. A change of the mode decides whether rows change the balance, so look at the dry run.', false,
    { account: accountRef, name: merchantName.optional(), mode: z.enum(['auto', 'semi', 'manual']).optional(), repayment_day: z.int().min(1).max(31).nullable().optional() },
    async (s, { account: reference, name, mode, repayment_day: repaymentDay }) => {
      const account = await accountOf(s, reference)
      if (name === undefined && mode === undefined && repaymentDay === undefined) throw badRequest('Give a name, a mode or a repayment day.')
      return { view: accountFields(s, () => account.id), apply: async () => {
        await s.accounts.write({ ...(name !== undefined && { name }), ...(mode && { mode }), ...(repaymentDay !== undefined && { repaymentDay }) }, account.id)
        return { title: `修改账户 ${accountLabel(account)}`, account: account.id }
      } }
    })

  const shares = z.string().regex(/^\d{1,12}(?:\.\d{1,4})?$/, 'Use a number of shares such as 1234.56')
  tool('add_holding', 'Add a holding', 'Adds a fund or stock to an investment account with the shares and cost of one day. Funds bought through Alipay come from the statements by themselves.', true,
    { account: accountRef, code: z.string().regex(/^\d{6}$/, 'Use the six digits of the code'), name: merchantName, type: z.enum(['broad_index', 'bond', 'qdii', 'mixed', 'money', 'stock'] satisfies [SecurityType, ...SecurityType[]]), date: isPastDay, shares, cost: orZero.describe('What these shares cost, in yuan.') },
    async (s, { account: name, code, name: security, type, date, shares, cost }) => {
      const account = await accountOf(s, name)
      if (groupOf(account) !== 'invest') throw badRequest('A holding needs an investment account (投资账户).')
      let id: string | null = null
      return { view: holdingFields(s, () => id), apply: async () => {
        const holding = await s.investments.createHolding({ accountId: account.id, code, name: security, type, openingDate: date, openingShares: shares, openingCostCents: toCents(cost) })
        id = holding.id
        return { title: `新增持仓 ${security}`, account: account.id, created: { holding_id: id } }
      } }
    })
  tool('set_holding_shares', 'Set the shares of a holding', 'Records how many shares the app or the broker showed at the end of a day. The difference becomes an adjustment.', false,
    { holding_id: z.string().min(1).max(200), date: isPastDay, shares },
    async (s, { holding_id: id, date, shares }) => {
      const holding = await holdingOf(s, id)
      return { view: holdingFields(s, () => id), apply: async () => {
        await s.investments.updateShares(id, { date, shares })
        return { title: `更新 ${holding.security.name} 的份额`, account: holding.accountId }
      } }
    })
  tool('add_trade', 'Add a trade', 'Adds a purchase, sale, dividend or reinvested dividend to a holding. With payment_id it is linked to the payment that carried the money, so that it does not count twice.', true,
    { holding_id: z.string().min(1).max(200), type: z.enum(['buy', 'sell', 'dividend', 'reinvest']), date: isPastDay, shares: shares.default('0').describe('0 for a dividend.'), amount: orZero.describe('Amount without the fee, in yuan.'), fee: orZero.default('0'), payment_id: paymentRef.optional() },
    async (s, { holding_id: id, type, date, shares, amount, fee, payment_id: payment }) => {
      const holding = await holdingOf(s, id)
      const cash = payment === undefined ? null : (await findPayment(s.db, payment)).root
      return { view: holdingFields(s, () => id), apply: async () => {
        const trade = await s.investments.addTrade(id, { type, date, shares, amountCents: toCents(amount), feeCents: toCents(fee), cashTransactionId: cash })
        return { title: `新增 ${holding.security.name} 的交易`, account: holding.accountId, created: { trade_id: trade.id } }
      } }
    })
  tool('remove_trade', 'Remove a trade', 'Removes a trade that was entered by hand. Trades from statements stay. Can be undone.', false, { trade_id: z.string().min(1).max(200).describe('From get_investments with include_trades.') },
    async (s, { trade_id: id }) => {
      const unknown = new NotFoundException('Unknown trade_id. Take it from get_investments with include_trades.')
      const trade = await s.db.holdingTrade.findUnique({ where: { id } })
      if (!trade) throw unknown
      if (trade.cashTransactionId) await requireVisible(s.db, [trade.cashTransactionId], unknown)
      const holding = await holdingOf(s, trade.holdingId)
      return { view: holdingFields(s, () => trade.holdingId), apply: async () => {
        await s.investments.deleteTrade(id)
        return { title: `删除 ${holding.security.name} 的交易`, account: holding.accountId }
      } }
    })

  const cycle = z.enum(['monthly', 'yearly'])
  const chargeOf = async (s: Services, id: string) => {
    const charge = (await s.recurring.list()).find(item => item.id === id)
    if (!charge) throw new NotFoundException('Unknown charge_id. Take it from "recorded" in list_recurring.')
    return charge
  }
  tool('add_recurring_charge', 'Record a regular charge', 'Records a subscription or another regular charge, so that it shows before it is due.', true,
    { name: merchantName, amount: positive, currency: z.string().regex(/^[A-Z]{3}$/).default('CNY'), cycle, next_date: day, account: accountRef.optional(), category: categoryRef.optional() },
    async (s, { name, amount, currency, cycle, next_date: nextDate, account, category }) => {
      let id: string | null = null
      const [accountId, categoryId] = [account ? (await accountOf(s, account)).id : null, category ? categoryFor(category, 'expense').id : null]
      return { view: chargeFields(s, () => id), apply: async () => {
        const charge = await s.recurring.create({ name, amountCents: toCents(amount), currency, cycle, nextDate, accountId, categoryId })
        id = charge.id
        return { title: `新增定期支出 ${name}`, created: { charge_id: id } }
      } }
    })
  tool('change_recurring_charge', 'Change a regular charge', 'Changes a recorded regular charge. Give only what changes.', false,
    { charge_id: z.string().min(1).max(200), name: merchantName.optional(), amount: positive.optional(), cycle: cycle.optional(), next_date: day.optional(), account: accountRef.nullable().optional(), category: categoryRef.nullable().optional() },
    async (s, { charge_id: id, name, amount, cycle, next_date: nextDate, account, category }) => {
      const charge = await chargeOf(s, id)
      const input = { ...(name && { name }), ...(amount && { amountCents: toCents(amount) }), ...(cycle && { cycle }), ...(nextDate && { nextDate }),
        ...(account !== undefined && { accountId: account && (await accountOf(s, account)).id }), ...(category !== undefined && { categoryId: category && categoryFor(category, 'expense').id }) }
      if (!Object.keys(input).length) throw badRequest('Give what changes.')
      return { view: chargeFields(s, () => id), apply: async () => { await s.recurring.update(id, input); return { title: `修改定期支出 ${charge.name}` } } }
    })
  tool('remove_recurring_charge', 'Remove a regular charge', 'Removes a recorded regular charge. Payments stay. Can be undone.', false, { charge_id: z.string().min(1).max(200) },
    async (s, { charge_id: id }) => {
      const charge = await chargeOf(s, id)
      return { view: chargeFields(s, () => id), apply: async () => { await s.recurring.delete(id); return { title: `删除定期支出 ${charge.name}` } } }
    })

  tools.push({
    name: 'list_changes', title: 'What you changed', description: 'The changes made with your access token, newest first, with change_id, run, reason and what was different before and after.',
    input: z.strictObject({ page: z.int().min(1).max(10_000).default(1) }), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    answer: input => answering(() => changes.listForTool(caller, input.page as number)),
  }, {
    name: 'undo_changes', title: 'Undo changes',
    description: 'Takes back one change (change_id) or all changes of a round of work (run), newest first. What the user, a file or you changed again later stays as it is and is named in left_alone.',
    input: z.strictObject({ change_id: z.string().min(1).max(100).optional(), run: z.string().min(1).max(60).optional(), reason, dry_run: dryRun }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    answer: input => answering(() => changes.undoForTool(caller, input as Parameters<Changes['undoForTool']>[1])),
  })
  return tools
}
