import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { Account, Rule, RuleInput, TransactionPatch, TransactionsPage } from '@ledger/shared'
import { retryWrite } from '../../database'
import { Prisma, type PrismaClient, type CategoryRule } from '../../generated/client'
import type { TransactionViews } from '../../ports'
import { peopleField, shownPeople } from '../../ingest/people'
import { hiddenNames, isHidden, requireVisible } from '../hidden/hidden'
import { paymentFlows } from '../journal/flow'
import { Merchants } from './merchants'
import { addRule, Categorizer, ruleData } from './classify'
import { categoryKind, loanPrincipal, nodes } from './taxonomy'
import { categoryIdSql, categoryJoins, guessedSql, publicAccount, transactionViews, visibleId } from './transaction-view'

type Query = Record<string, unknown>

function textFilter(value: unknown) {
  return value === undefined || typeof value === 'string' && value.length <= 128
}
function pageFilter(value: unknown) {
  return typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value)
}
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/

export class CategoriesService implements TransactionViews {
  constructor(readonly db: PrismaClient, readonly categorizer = new Categorizer()) {}

  async byIds(ids: string[]) {
    return this.db.$transaction(async tx => {
      const known = new Map<string, string>()
      const distinct = [...new Set(ids)]
      for (let offset = 0; offset < distinct.length; offset += 100) {
        const batch = distinct.slice(offset, offset + 100)
        const resolved = await tx.$queryRaw<{ input: string; target: string }[]>`
          WITH RECURSIVE chain(input, target, next) AS (
            SELECT id, id, mergedIntoId FROM transactions WHERE id IN (${Prisma.join(batch)})
            UNION
            SELECT chain.input, t.id, t.mergedIntoId FROM chain JOIN transactions t ON t.id = chain.next
          ) SELECT input, target FROM chain JOIN transactions t ON t.id = chain.target WHERE next IS NULL AND NOT ${isHidden}
        `
        for (const row of resolved) known.set(row.input, row.target)
      }
      const visible = [...new Set(distinct.flatMap(id => known.has(id) ? [known.get(id)!] : []))]
      const views = []
      for (let offset = 0; offset < visible.length; offset += 100) views.push(...await transactionViews(tx, visible.slice(offset, offset + 100)))
      return views
    })
  }

  async initialize() {
    await retryWrite(() => this.db.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM transactions t LEFT JOIN classifications c ON c.transactionId = t.id
        WHERE (c.transactionId IS NULL OR c.label = '') AND t.mergedIntoId IS NULL AND t.state = 'posted'
          AND (t.kind <> 'refund' OR t.parentId IS NULL)
      `
      await this.categorizer.run(tx, rows.map(row => row.id))
    }, { timeout: 30000 }))
  }

  /** The visible rows, or only the hidden ones. */
  async transactions(query: Query, hidden = false): Promise<TransactionsPage> {
    const { month, account, person, category, q, id: only, page = '1', pageSize = '50' } = query
    if ((month !== undefined && (typeof month !== 'string' || !monthPattern.test(month))) ||
        (person !== undefined && person !== '1' && person !== '2') || !textFilter(account) || !textFilter(q) || !textFilter(only) || !pageFilter(page) || !pageFilter(pageSize) || Number(pageSize) > 100 ||
        (category !== undefined && (typeof category !== 'string' || !['none', 'guessed'].includes(category) && !nodes.has(category)))) {
      throw new BadRequestException('Invalid transaction filter or paging')
    }
    const id = category as string | undefined
    const node = nodes.get(id ?? '')
    const categoryFilter = id === 'none' ? Prisma.sql`AND ${categoryIdSql} IS NULL`
      : id === 'guessed' ? Prisma.sql`AND ${guessedSql}`
      : node ? Prisma.sql`AND ${categoryIdSql} IN (${Prisma.join([node.id, ...node.children.map(child => child.id)])})` : Prisma.empty
    const search = typeof q === 'string' && q ? `%${q.replace(/[!%_]/g, character => '!' + character)}%` : null
    const filter = Prisma.sql`
      FROM transactions t ${node || id ? categoryJoins : Prisma.empty}
      WHERE t.mergedIntoId IS NULL AND ${hidden ? isHidden : Prisma.sql`NOT ${isHidden}`}
      ${month ? Prisma.sql`AND t.effectiveAt >= ${month + '-01'} AND t.effectiveAt < ${month + '-32'}` : Prisma.empty}
      ${account ? Prisma.sql`AND EXISTS (SELECT 1 FROM postings p WHERE p.transactionId = t.id AND p.accountId = ${account})` : Prisma.empty}
      ${person ? Prisma.sql`AND EXISTS (SELECT 1 FROM postings p JOIN accounts a ON a.id = p.accountId WHERE p.transactionId = t.id AND a.kind <> 'clearing' AND a.personId = ${Number(person)})` : Prisma.empty}
      ${only ? Prisma.sql`AND t.id = ${only}` : Prisma.empty}
      ${search ? Prisma.sql`AND (t.counterparty LIKE ${search} ESCAPE '!' OR t.description LIKE ${search} ESCAPE '!')` : Prisma.empty}
      ${categoryFilter}
    `
    const size = Number(pageSize)
    const current = Number(page)
    return this.db.$transaction(async tx => {
      const [count] = await tx.$queryRaw<{ count: bigint }[]>`SELECT count(*) AS count ${filter}`
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id ${filter} ORDER BY t.effectiveAt DESC, t.id ASC LIMIT ${size} OFFSET ${(current - 1) * size}
      `
      const flows = await paymentFlows(tx, rows.map(row => row.id))
      const entries = (await transactionViews(tx, rows.map(row => row.id))).map(entry => ({ ...entry, ...(flows.has(entry.id) && { flow: flows.get(entry.id) }) }))
      const people = await shownPeople(tx)
      const accounts = await tx.account.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 100 })
      const listed = new Map<string, Account>(accounts.map(account => [account.id, publicAccount(account, people)]))
      for (const entry of entries) for (const posting of entry.postings) listed.set(posting.accountId, posting.account)
      return { total: Number(count.count), page: current, pageSize: size, accounts: [...listed.values()], ...peopleField(people), entries }
    })
  }

  async patch(id: string, input: TransactionPatch) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Invalid transaction patch')
    const { note, categoryId, saveAsRule } = input
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 2000)) throw new BadRequestException('Invalid note')
    if (saveAsRule !== undefined && (!saveAsRule || typeof saveAsRule !== 'object')) throw new BadRequestException('Invalid category rule')
    return retryWrite(() => this.db.$transaction(async tx => {
      const target = await visibleId(tx, id)
      if (!target) throw new NotFoundException('Transaction not found')
      await requireVisible(tx, [target], new NotFoundException('Transaction not found'))
      const row = await tx.transaction.findUniqueOrThrow({ where: { id: target } })
      const original = row.kind === 'refund' && row.parentId ? await visibleId(tx, row.parentId) : null
      const categoryTarget = original ?? target
      const editedAt = async (field: 'categoryEditedAt' | 'noteEditedAt') => {
        const { _max } = await tx.transactionAnnotation.aggregate({ _max: { [field]: true } })
        return new Date(Math.max(Date.now(), Number(_max[field] ?? 0) + 1))
      }
      if (categoryId !== undefined) {
        const allowed = categoryId === null || (categoryId === loanPrincipal ? (row.kind === 'expense' || original !== null) && !saveAsRule
          : typeof categoryId === 'string' && nodes.get(categoryId)?.kind === categoryKind(row.kind))
        if (!allowed) {
          throw new BadRequestException('Invalid transaction category')
        }
        const data = { categoryId, userCategory: true, categoryEditedAt: await editedAt('categoryEditedAt') }
        await tx.transactionAnnotation.upsert({
          where: { transactionId: categoryTarget }, create: { transactionId: categoryTarget, ...data }, update: data,
        })
      }
      if (note !== undefined) {
        const data = { note, noteEditedAt: await editedAt('noteEditedAt') }
        await tx.transactionAnnotation.upsert({ where: { transactionId: target }, create: { transactionId: target, ...data }, update: data })
      }
      let classified = false
      if (!saveAsRule && categoryId && categoryId !== loanPrincipal) {
        const stored = await tx.classification.findUnique({ where: { transactionId: categoryTarget } })
        const appliedRule = stored?.ruleId ? await tx.categoryRule.findUnique({ where: { id: stored.ruleId } }) : null
        // A refund without its purchase says nothing about the merchant.
        const learns = row.kind !== 'refund' || original !== null
        if (learns && (stored?.source === 'ai' || stored?.source === 'keyword' || appliedRule?.createdFrom === 'learned' && appliedRule.priority === 0 &&
            appliedRule.field === 'counterparty' && appliedRule.op === 'equals')) {
          const merchant = original ? await tx.transaction.findUniqueOrThrow({ where: { id: original } }) : row
          if (merchant.counterparty.trim()) {
            await this.learnMerchant(tx, merchant.counterparty, categoryId)
            classified = true
          }
        }
      }
      if (saveAsRule) {
        await addRule(tx, saveAsRule, 'learned')
      }
      // Refunds of the same merchant follow this choice.
      if (saveAsRule || categoryId !== undefined && !classified) await this.categorizer.rebuild(tx)
      return (await transactionViews(tx, [target]))[0]
    }, { timeout: 30000 }))
  }

  /** One answer for all these rows, without a rule for the names in them. */
  async setCategory(tx: Prisma.TransactionClient, ids: string[], categoryId: string) {
    const { _max } = await tx.transactionAnnotation.aggregate({ _max: { categoryEditedAt: true } })
    const data = { categoryId, userCategory: true, categoryEditedAt: new Date(Math.max(Date.now(), Number(_max.categoryEditedAt ?? 0) + 1)) }
    for (const id of ids) await tx.transactionAnnotation.upsert({ where: { transactionId: id }, create: { transactionId: id, ...data }, update: data })
    await this.categorizer.rebuild(tx)
  }

  /** One rule for the merchant under all its names. */
  async learnMerchant(tx: Prisma.TransactionClient, name: string, categoryId: string) {
    const kind = nodes.get(categoryId)?.kind
    const merchants = await Merchants.load(tx)
    const merchant = merchants.of(name)
    const learned = (await tx.categoryRule.findMany({ where: { field: 'counterparty', op: 'equals', createdFrom: 'learned' } }))
      .filter(rule => nodes.get(rule.categoryId)?.kind === kind &&
        (rule.value === name || merchant !== null && merchants.of(rule.value) === merchant))
    if (learned.length) await tx.categoryRule.updateMany({ where: { id: { in: learned.map(rule => rule.id) } }, data: { categoryId } })
    else await addRule(tx, { field: 'counterparty', op: 'equals', value: name, categoryId, priority: 0 }, 'learned')
    await this.categorizer.rebuild(tx)
  }

  async rules(month: string, ids?: string[]): Promise<Rule[]> {
    const [rules, hits, nameIsHidden] = await Promise.all([
      this.db.categoryRule.findMany({ orderBy: [{ priority: 'asc' }, { id: 'asc' }] }),
      this.db.$queryRaw<{ id: string; hits: bigint }[]>`
        SELECT classification.ruleId AS id, count(*) AS hits FROM transactions t ${categoryJoins}
        WHERE t.mergedIntoId IS NULL AND t.state = 'posted' AND classification.ruleId IS NOT NULL
          AND annotation.transactionId IS NULL AND substr(t.effectiveAt, 1, 7) = ${month} AND NOT ${isHidden}
        GROUP BY classification.ruleId
      `,
      hiddenNames(this.db),
    ])
    const counts = new Map(hits.map(hit => [hit.id, Number(hit.hits)]))
    return rules.filter(rule => (!ids || ids.includes(rule.categoryId)) && !nameIsHidden(rule.value)).map(rule => renderRule(rule, counts.get(rule.id) ?? 0))
  }

  async rule(body: Partial<RuleInput>, month: string, id?: string) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid category rule')
    const rule = await retryWrite(() => this.db.$transaction(async tx => {
      const current = id ? await tx.categoryRule.findUnique({ where: { id } }) : null
      if (id && !current) throw new NotFoundException('Rule not found')
      const rule = current
        ? await tx.categoryRule.update({ where: { id: current.id }, data: ruleData({ ...renderRule(current, 0), ...body }) })
        : await addRule(tx, body, 'manual')
      await this.categorizer.rebuild(tx)
      return rule
    }, { timeout: 30000 }))
    return (await this.rules(month)).find(item => item.id === rule.id) ?? renderRule(rule, 0)
  }

  async deleteRule(id: string) {
    return retryWrite(() => this.db.$transaction(async tx => {
      const { count } = await tx.categoryRule.deleteMany({ where: { id } })
      if (!count) throw new NotFoundException('Rule not found')
      await this.categorizer.rebuild(tx)
      return { ok: true }
    }, { timeout: 30000 }))
  }
}
function renderRule(rule: CategoryRule, monthHits: number): Rule {
  return { ...rule, field: rule.field as Rule['field'], op: rule.op as Rule['op'], createdFrom: rule.createdFrom as Rule['createdFrom'],
    categoryName: nodes.get(rule.categoryId)?.name ?? '', monthHits }
}
