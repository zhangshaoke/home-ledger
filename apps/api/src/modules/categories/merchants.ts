import type { Prisma } from '../../generated/client'
import { payee, paymentPrefix } from './person-name'
import { isCard } from './privacy'

const prefixes = new RegExp(`^(?:(?:${paymentPrefix})[-—_]+)+`, 'u')
const cutLength = 8
const long = (key: string) => [...key].length >= cutLength

/** What stays equal when the same merchant is written differently. Masked names stand for many people and have none. */
export function merchantKey(name: string) {
  const text = name.normalize('NFKC').toLowerCase().replace(/\s/g, '')
  if (!text || text.includes('*')) return null
  let key = payee(text).name.replace(prefixes, '') || text
  for (;;) {
    const [, base, repeated] = /^(.+)\(([^()]+)\)$/u.exec(key) ?? []
    if (!base || !base.includes(repeated) && !repeated.includes(base)) return key
    key = base
  }
}

const startsWith = (sorted: string[], prefix: string) => {
  let low = 0, high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (sorted[middle] < prefix) low = middle + 1
    else high = middle
  }
  let end = low
  while (end < sorted.length && sorted[end].startsWith(prefix)) end++
  return sorted.slice(low, end)
}

/** Knows every name in the ledger, so a name that the bank cut off finds the only merchant it can be. */
export class Merchants {
  private readonly full = new Map<string, string>()

  constructor(names: { counterparty: string; source: string | null }[]) {
    const keys = new Set<string>()
    const printed = new Set<string>()
    for (const { counterparty, source } of names) {
      const key = merchantKey(counterparty)
      if (!key) continue
      keys.add(key)
      if (isCard(source ?? undefined) && long(key)) printed.add(key)
    }
    const sorted = [...keys].sort()
    for (const key of printed) {
      const longer = startsWith(sorted, key).filter(other => other !== key)
      // A sorted list has every extension of a name directly behind it.
      const complete = longer.filter((other, i) => !longer[i + 1]?.startsWith(other))
      if (complete.length === 1) this.full.set(key, complete[0])
    }
  }

  static async load(tx: Prisma.TransactionClient) {
    return new Merchants((await tx.transaction.findMany({
      select: { counterparty: true, sourceRecord: { select: { source: true } } },
    })).map(row => ({ counterparty: row.counterparty, source: row.sourceRecord?.source ?? null })))
  }

  of(name: string) {
    const key = merchantKey(name)
    return key && (this.full.get(key) ?? key)
  }
}

/** Names of blocked rows. A name that could be one of them in another form is blocked too. */
export class BlockedNames {
  private readonly keys = new Set<string>()
  private readonly known = new Map<string, boolean>()

  /** Add every name before the first question. */
  constructor(private readonly merchants: Merchants) {}

  add(name: string) {
    const key = merchantKey(name)
    if (key) this.keys.add(key).add(this.merchants.of(name)!)
  }

  has(name: string) {
    const key = merchantKey(name)
    if (!key) return false
    let blocked = this.known.get(key)
    if (blocked === undefined) {
      blocked = this.keys.has(key) || this.keys.has(this.merchants.of(name)!) ||
        [...this.keys].some(other => long(key) && other.startsWith(key) || long(other) && key.startsWith(other))
      this.known.set(key, blocked)
    }
    return blocked
  }
}
