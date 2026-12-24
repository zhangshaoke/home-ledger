import { BadRequestException } from '@nestjs/common'
import type { Rule, RuleInput } from '@ledger/shared'
import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { Prisma, type CategoryRule } from '../../generated/client'
import type { EventStage } from '../../ports'
import { keywordCategory } from './keywords'
import { BlockedNames, Merchants } from './merchants'
import { flaggedEvidence, isCard, personalCardName, personEvidence, privateName, sharedEvidence } from './privacy'
import { utilityOf } from '../utilities/detect'
import { categoryKind, loanPrincipal, nodes, providerCategory, utilityCategories } from './taxonomy'
import { channel } from './transaction-view'

const fields = ['counterparty', 'description', 'channel', 'currency']
const operators = ['contains', 'equals', 'regex']
const regexLimit = 128
const sampleLimit = 512
export function ruleData(input: Partial<RuleInput>) {
  const { field, op, value, categoryId, priority = 100 } = input
  if (!field || !fields.includes(field) || !op || !operators.includes(op) ||
      typeof value !== 'string' || !value.trim() || value.length > 256 ||
      typeof categoryId !== 'string' || !nodes.has(categoryId) || categoryId === loanPrincipal ||
      !Number.isSafeInteger(priority) || priority < 0 || priority > 1_000_000) {
    throw new BadRequestException('Invalid category rule')
  }
  if (op === 'contains' && value.split('、').some(word => !word.trim())) throw new BadRequestException('Empty rule word')
  if (op === 'regex') {
    if (value.length > regexLimit) throw new BadRequestException('Regex is too long')
    try {
      new RegExp(value, 'iu')
    } catch {
      throw new BadRequestException('Invalid regex')
    }
  }
  return { field, op, value, categoryId, priority }
}

export function outboundName(name: string) {
  return name.trim().replace(/\p{Nd}{4,}/gu, '').trim()
}

function eligibleLabel(row: { counterparty: string; category: string | null; kind: string; blocked: boolean }) {
  const name = row.counterparty
  if (row.blocked || !['expense', 'income', 'refund'].includes(row.kind) || name.length > 256 ||
      /[*＊\p{Cc}]/u.test(name) || !outboundName(name)) return null
  return name
}

type Candidate = { counterparty: string; description: string; currency: string; sourceRecord: { source: string } | null }
function matcher(rule: CategoryRule, candidates: Candidate[]) {
  const samples = candidates.map(row => rule.field === 'channel'
    ? channel(row.sourceRecord?.source) : row[rule.field as 'counterparty' | 'description' | 'currency'])
  if (rule.op === 'regex') {
    try {
      return runInNewContext('samples.map(sample => new RegExp(pattern, "iu").test(sample.slice(0, limit)))', {
        samples, pattern: rule.value, limit: sampleLimit,
      }, { timeout: 20 }) as boolean[]
    } catch {
      return null
    }
  }
  const words = rule.value.split('、').map(word => word.trim().toLowerCase())
  return samples.map(value => rule.op === 'equals' ? value.trim().toLowerCase() === rule.value.trim().toLowerCase()
    : words.some(word => value.toLowerCase().includes(word)))
}

type Projected = {
  transactionId: string; kind: string; label: string | null; merchant: string | null
  categoryId: string | null; source: string | null; ruleId: string | null
  /** the AI was not sure, or the name may not be sent and nothing else is known */
  guessed: boolean
  /** a payment to or from a person */
  personal: boolean
  /** the AI had no idea, so only the owner can know */
  asked: boolean
}
const projectedFields = ['kind', 'label', 'merchant', 'categoryId', 'source', 'ruleId', 'guessed', 'personal', 'asked'] as const
type Choice = Pick<Projected, 'categoryId' | 'source'> & Partial<Pick<Projected, 'ruleId' | 'guessed'>>

/** Counts categories. The most frequent one wins, equal counts are decided by the id. */
class Votes {
  private readonly counts = new Map<string, Map<string, { count: number; choice: Choice }>>()

  add(key: string, choice: Choice) {
    const counts = this.counts.get(key) ?? new Map<string, { count: number; choice: Choice }>()
    this.counts.set(key, counts)
    const id = choice.categoryId!
    const known = counts.get(id)
    // One certain row is enough to make the category certain.
    counts.set(id, { count: (known?.count ?? 0) + 1, choice: known && !known.choice.guessed ? known.choice : choice })
  }

  winner(key: string) {
    return [...this.counts.get(key) ?? []].sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1))[0]?.[1].choice
  }
}

/** Small vendors and shared bills are mostly food. */
const localGuess = (kind: string, description: string) => kind === 'income' ? 'other-income-3' : keywordCategory(description) ?? 'food'

const pair = (kind: string, name: string) => JSON.stringify([kind, name])

export class Categorizer implements EventStage {
  /** Every row can decide another row of the same merchant, so the result is always computed for the whole ledger. */
  private async project(tx: Prisma.TransactionClient) {
    const [rules, decisions, stored, rows, evidence, edits] = await Promise.all([
      tx.categoryRule.findMany({ orderBy: [{ priority: 'asc' }, { id: 'asc' }] }),
      tx.merchantAiDecision.findMany({ where: { OR: [{ agreed: true }, { settled: true }] }, orderBy: { label: 'asc' } }),
      tx.classification.findMany(),
      tx.transaction.findMany({
        where: { state: 'posted', mergedIntoId: null, NOT: { kind: 'refund', parentId: { not: null } } },
        orderBy: { id: 'asc' },
        select: { id: true, kind: true, category: true, counterparty: true, description: true, currency: true, sourceRecord: { select: { source: true } } },
      }),
      // Merged copies and the raw provider records can carry privacy-sensitive types even
      // when the winning projected row has a different provider category.
      tx.$queryRaw<{ id: string; target: string; counterparty: string; description: string; source: string | null; marked: number; person: number; shared: number; flagged: number }[]>`
        SELECT e.id, coalesce(e.mergedIntoId, e.id) AS target, e.counterparty, e.description, r.source, e.aiPrivate AS marked,
          max(${personEvidence}) AS person, max(${sharedEvidence}) AS shared, max(${flaggedEvidence}) AS flagged
        FROM transactions e LEFT JOIN source_records r ON r.id = e.sourceRecordId
        LEFT JOIN observations o ON o.sourceRecordId = r.id GROUP BY e.id
      `,
      tx.$queryRaw<{ target: string; categoryId: string | null }[]>`
        SELECT coalesce(e.mergedIntoId, e.id) AS target, a.categoryId FROM transaction_annotations a
        JOIN transactions e ON e.id = a.transactionId WHERE a.userCategory ORDER BY a.categoryEditedAt, e.id
      `,
    ])
    const merchants = new Merchants(evidence)
    const blockedNames = new BlockedNames(merchants)
    const privacy = new Map<string, { blocked: boolean; personal: boolean; flagged: boolean; copies: { counterparty: string; description: string }[] }>()
    for (const { id, target, counterparty, description, source, marked, person, shared, flagged } of evidence) {
      const hidden = person || shared || flagged || privateName(counterparty, source ?? undefined)
      const item = privacy.get(target) ?? { blocked: false, personal: false, flagged: false, copies: [] }
      privacy.set(target, item)
      const own = id === target
      if (hidden || own && marked) item.blocked = true
      if (person || own && isCard(source ?? undefined) && personalCardName(counterparty)) item.personal = true
      if (flagged) item.flagged = true
      if (!own) item.copies.push({ counterparty, description })
      if (hidden || marked) blockedNames.add(counterparty)
    }

    const timedOut = new Set<string>()
    const choices = new Map<string, CategoryRule[]>()
    for (let start = 0; start < rows.length; start += 90) {
      const batch = rows.slice(start, start + 90)
      for (const rule of rules) {
        if (timedOut.has(rule.id)) continue
        const matches = matcher(rule, batch)
        if (!matches) {
          timedOut.add(rule.id)
          console.warn('Category regex timed out; skipped for this classification run', rule.id)
        } else batch.forEach((row, i) => { if (matches[i]) choices.set(row.id, [...choices.get(row.id) ?? [], rule]) })
      }
    }
    const nameRules = rules.filter(rule => rule.field === 'counterparty' && rule.op === 'equals')
      .map(rule => ({ rule, name: rule.value.trim().toLowerCase(), merchant: merchants.of(rule.value) }))
    const answers = new Map<string, (typeof decisions)[number]>()
    const rank = (decision: (typeof decisions)[number]) => decision.agreed ? 0 : decision.categoryId ? 1 : 2
    for (const decision of decisions.sort((a, b) => rank(a) - rank(b))) {
      if (decision.categoryId && nodes.get(decision.categoryId)?.kind !== decision.kind) continue
      const merchant = merchants.of(decision.label)
      const keys = [pair(decision.kind, '=' + decision.label), ...merchant ? [pair(decision.kind, merchant)] : []]
      // Certain answers come first and are never replaced by a guess.
      for (const key of keys) if (!answers.has(key)) answers.set(key, decision)
    }
    const provided = new Votes()
    for (const row of rows) {
      const kind = categoryKind(row.kind)
      const merchant = merchants.of(row.counterparty)
      const categoryId = providerCategory(kind, row.category)
      if (merchant && categoryId && row.kind !== 'fee' && !privacy.get(row.id)!.personal) {
        provided.add(pair(kind, merchant), { categoryId, source: 'merchant' })
      }
    }

    const edited = new Map(edits.map(edit => [edit.target, edit.categoryId]))
    const purchases = new Votes()
    const results = new Map<string, Projected>()
    const decide = (row: (typeof rows)[number]): Projected => {
      const kind = categoryKind(row.kind)
      const refund = row.kind === 'refund'
      const merchant = merchants.of(row.counterparty)
      const { blocked, personal, flagged, copies } = privacy.get(row.id)!
      const sameKind = (rule: CategoryRule) => !timedOut.has(rule.id) && nodes.get(rule.categoryId)?.kind === kind
      const copyNames = copies.map(({ counterparty: name }) => ({ name: name.trim().toLowerCase(), merchant: merchants.of(name) }))
      const direct = choices.get(row.id)?.find(sameKind)
      const named = nameRules.find(({ rule, merchant: other }) => merchant && other === merchant && sameKind(rule))?.rule
      const rule = (named && direct && named.priority < direct.priority ? named : direct ?? named)
        // The owner's choice for a merchant still holds after its card row merged into a wallet row with another name.
        ?? nameRules.find(({ rule, name, merchant: other }) => rule.createdFrom === 'learned' && sameKind(rule) &&
          copyNames.some(copy => copy.name === name || other && copy.merchant === other))?.rule
      const exact = answers.get(pair(kind, '=' + row.counterparty))
      const answer = exact?.categoryId ? exact : (merchant && answers.get(pair(kind, merchant))) || exact
      const ai: Choice | null = answer?.categoryId ? { categoryId: answer.categoryId, source: 'ai', guessed: !answer.agreed } : null
      const provider = providerCategory(kind, row.category)
      // 居住缴费 of a wallet and the names of shops are less exact than what the payment is for.
      const utility = kind === 'expense' && !personal ? utilityOf(row, copies) : null
      const keyword = kind === 'expense' ? keywordCategory(row.counterparty) : null
      const decided: Choice | null | undefined = rule ? { categoryId: rule.categoryId, source: 'rule', ruleId: rule.id }
        : utility ? { categoryId: utilityCategories[utility], source: provider ? 'provider' : 'keyword' }
        : provider ? { categoryId: provider, source: 'provider' }
        : (refund && merchant ? purchases.winner(merchant) : null)
          ?? (answer?.agreed ? ai : null)
          ?? (merchant ? provided.winner(pair(kind, merchant)) : null)
          ?? (keyword ? { categoryId: keyword, source: 'keyword' } : ai)
      // A refund does not say what kind of payment it returns, and a card row may print a name that the wallet hides.
      const comparable = refund || isCard(row.sourceRecord?.source)
      const hidden = blocked || !merchant || refund && personalCardName(row.counterparty) || comparable && blockedNames.has(row.counterparty)
      // Nobody else will be asked about such a name, so a guess on this machine keeps it from becoming a question.
      const local = hidden && merchant && !personal && !flagged && !refund
      const choice = decided ?? (local ? { categoryId: localGuess(kind, row.description), source: 'keyword', guessed: true } : null)
      return {
        transactionId: row.id, kind, merchant, personal, label: eligibleLabel({ ...row, blocked: hidden }),
        categoryId: choice?.categoryId ?? null, source: choice?.source ?? null, ruleId: choice?.ruleId ?? null,
        guessed: choice?.guessed ?? false, asked: !choice && Boolean(answer),
      }
    }
    for (const row of rows) {
      if (row.kind === 'refund') continue
      const result = decide(row)
      results.set(row.id, result)
      const categoryId = edited.has(row.id) ? edited.get(row.id)! : result.categoryId
      if (row.kind !== 'expense' || !categoryId || categoryId === loanPrincipal || !result.merchant) continue
      purchases.add(result.merchant, (result.source === 'ai' || result.guessed) && !edited.has(row.id)
        ? { categoryId, source: result.source, guessed: result.guessed } : { categoryId, source: 'merchant' })
    }
    for (const row of rows) if (row.kind === 'refund') results.set(row.id, decide(row))

    const before = new Map(stored.map(item => [item.transactionId, item]))
    const removed = stored.filter(item => !results.has(item.transactionId)).map(item => item.transactionId)
    for (let start = 0; start < removed.length; start += 500) {
      await tx.classification.deleteMany({ where: { transactionId: { in: removed.slice(start, start + 500) } } })
    }
    const changed = [...results.values()].filter(item => {
      const old = before.get(item.transactionId)
      return !old || projectedFields.some(field => old[field] !== item[field])
    })
    for (let start = 0; start < changed.length; start += 90) {
      const tuples = changed.slice(start, start + 90).map(item => Prisma.sql`(${Prisma.join([
        item.transactionId, ...projectedFields.map(field => item[field]),
      ])})`)
      await tx.$executeRaw`
        INSERT INTO classifications (transactionId, kind, label, merchant, categoryId, source, ruleId, guessed, personal, asked)
        VALUES ${Prisma.join(tuples)}
        ON CONFLICT (transactionId) DO UPDATE SET
          kind = excluded.kind, label = excluded.label, merchant = excluded.merchant, categoryId = excluded.categoryId,
          source = excluded.source, ruleId = excluded.ruleId, guessed = excluded.guessed, personal = excluded.personal, asked = excluded.asked
      `
    }
    return [...removed, ...changed.map(item => item.transactionId)]
  }

  async run(tx: Prisma.TransactionClient, changedTransactionIds: string[]) {
    if (!changedTransactionIds.length) return []
    const affected = new Set([...changedTransactionIds, ...await this.project(tx)])
    const ids = [...affected].sort()
    for (let start = 0; start < ids.length; start += 90) {
      const batch = ids.slice(start, start + 90)
      const related = await tx.transaction.findMany({
        where: { OR: [{ parentId: { in: batch } }, { mergedIntoId: { in: batch } }, { id: { in: batch } }] },
        select: { id: true, parentId: true, mergedIntoId: true },
      })
      for (const item of related) {
        affected.add(item.id)
        if (item.parentId) affected.add(item.parentId)
        if (item.mergedIntoId) affected.add(item.mergedIntoId)
      }
    }
    return [...affected]
  }

  async rebuild(tx: Prisma.TransactionClient) {
    await this.project(tx)
  }
}

export async function addRule(tx: Prisma.TransactionClient, input: Partial<RuleInput>, createdFrom: Rule['createdFrom']) {
  return tx.categoryRule.create({ data: { ...ruleData(input), id: randomUUID(), createdFrom } })
}
