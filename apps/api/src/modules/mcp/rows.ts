import { Prisma } from '../../generated/client'
import { bringForward } from '../recurring/recurring'
import { shanghaiToday } from '../metrics/metrics.service'
import { addedPrefix } from '../matching/added'
import { restore } from '../matching/projection'

type Db = Prisma.TransactionClient
/** A row as SQL literals, so that it comes back exactly as it was. */
type Row = Record<string, string>
export type RowChange = { table: string; key: string; before: Row | null; after: Row | null }

type Table = { name: string; key: string[]; where?: string; columns?: string[]; without?: string[] }
/**
 * Everything the owner or an AI tool enters. All other rows are worked out from these and the files, so they are neither
 * recorded nor put back but worked out again.
 */
const tables: Table[] = [
  { name: 'accounts', key: ['id'], where: `kind <> 'clearing' AND id NOT LIKE 'deposit:%'`, without: ['personId', 'personChosen'] },
  { name: 'balance_snapshots', key: ['id'] },
  { name: 'transaction_annotations', key: ['transactionId'] },
  { name: 'category_rules', key: ['id'] },
  { name: 'match_decisions', key: ['id'], where: `status <> 'auto'`, columns: ['id', 'winnerId', 'loserId', 'status'] },
  { name: 'owner_corrections', key: ['eventId', 'field'] },
  { name: 'loan_choices', key: ['transactionId'] },
  { name: 'securities', key: ['id'], columns: ['id', 'type'] },
  { name: 'holdings', key: ['id'], where: `id NOT LIKE 'fund:%'` },
  { name: 'holding_trades', key: ['id'], where: `id NOT LIKE 'fund:%'` },
  { name: 'recurring_charges', key: ['id'] },
  { name: 'utility_known', key: ['kind'] },
  { name: 'transactions', key: ['id'], where: `id LIKE '${addedPrefix}%'`, without: ['mergedIntoId', 'aiPrivate'] },
  { name: 'postings', key: ['id'], where: `transactionId LIKE '${addedPrefix}%'` },
]
const byName = new Map(tables.map(table => [table.name, table]))
const known = new Map<string, string[]>()

async function columnsOf(db: Db, { name, columns, without = [] }: Table) {
  if (columns) return columns
  const found = known.get(name) ?? (await db.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM pragma_table_info('${name}')`)).map(column => column.name).filter(column => !without.includes(column))
  known.set(name, found)
  return found
}

async function read(db: Db, table: Table, condition?: string) {
  const columns = await columnsOf(db, table)
  const where = [table.where, condition].filter(Boolean).map(part => `(${part})`).join(' AND ')
  const rows = await db.$queryRawUnsafe<{ key: string; data: string }[]>(
    `SELECT ${table.key.map(column => `"${column}"`).join(` || ' ' || `)} AS key, json_array(${columns.map(column => `quote("${column}")`).join(', ')}) AS data FROM "${table.name}"${where && ' WHERE ' + where}`)
  return new Map(rows.map(({ key, data }) => [key, data]))
}

/** The state before a change. The returned function tells what is different by then. */
export async function watch(db: Db) {
  const before = new Map<string, Map<string, string>>()
  for (const table of tables) before.set(table.name, await read(db, table))
  return async () => {
    const changes: RowChange[] = []
    for (const table of tables) {
      const [old, now, columns] = [before.get(table.name)!, await read(db, table), await columnsOf(db, table)]
      const row = (data: string | undefined): Row | null => data === undefined ? null
        : Object.fromEntries((JSON.parse(data) as string[]).map((value, i) => [columns[i], value]))
      for (const key of new Set([...old.keys(), ...now.keys()])) {
        if (old.get(key) !== now.get(key)) changes.push({ table: table.name, key, before: row(old.get(key)), after: row(now.get(key)) })
      }
    }
    return changes
  }
}

const text = (literal: string) => literal.slice(1, -1).replaceAll(`''`, `'`)
const condition = (table: Table, row: Row) => table.key.map(column => `"${column}" = ${row[column]}`).join(' AND ')

/** Whether a row still is what the change made of it. */
async function untouched(db: Db, { table: name, before, after }: RowChange) {
  const table = byName.get(name)!
  const columns = await columnsOf(db, table)
  const [data] = [...(await read(db, table, condition(table, (after ?? before)!))).values()]
  if (!after || data === undefined) return !after && data === undefined
  const values = JSON.parse(data) as string[]
  return columns.every((column, i) => values[i] === (after[column] ?? 'NULL') ||
    // The day of a regular charge moves on by itself.
    name === 'recurring_charges' && column === 'nextDate' &&
      text(values[i]) === bringForward({ nextDate: text(after.nextDate), cycle: text(after.cycle), anchorDay: Number(after.anchorDay) }, shanghaiToday()))
}

async function putBack(db: Db, { table: name, before, after }: RowChange) {
  const table = byName.get(name)!
  const where = condition(table, (after ?? before)!)
  if (name === 'securities') {
    // Prices can belong to a security by now. Without a holding it is in no figure.
    if (before && after) await db.$executeRawUnsafe(`UPDATE securities SET type = ${before.type} WHERE ${where}`)
    return
  }
  if (name === 'match_decisions') {
    const current = await db.matchDecision.findUnique({ where: { id: text((after ?? before)!.id) } })
    if (current) {
      if (current.status !== 'undone') await restore(db, await db.transaction.findUnique({ where: { id: current.winnerId } }) ?? undefined, current)
      await db.matchDecision.delete({ where: { id: current.id } })
    }
  } else if (before && after) {
    await db.$executeRawUnsafe(`UPDATE "${name}" SET ${Object.entries(before).map(([column, value]) => `"${column}" = ${value}`).join(', ')} WHERE ${where}`)
    return
  } else if (after) await db.$executeRawUnsafe(`DELETE FROM "${name}" WHERE ${where}`)
  if (before) await db.$executeRawUnsafe(`INSERT INTO "${name}" (${Object.keys(before).map(column => `"${column}"`).join(', ')}) VALUES (${Object.values(before).join(', ')})`)
}

const later = '之后又改过，保留现在的内容'

/** Takes one change back, or changes nothing and says why. Works out nothing yet. */
export async function takeBack(db: Db, changes: RowChange[]): Promise<string | null> {
  for (const change of changes) {
    if (change.table === 'securities' && !change.before) continue
    if (!await untouched(db, change)) return later
  }
  await db.$executeRawUnsafe('SAVEPOINT undo')
  const keep = async (reason: string) => {
    await db.$executeRawUnsafe('ROLLBACK TO undo')
    await db.$executeRawUnsafe('RELEASE undo')
    return reason
  }
  await db.$executeRawUnsafe('PRAGMA defer_foreign_keys = ON')
  try {
    // First what goes, so that a day can get its earlier balance back.
    for (const change of [...changes].sort((a, b) => Number(Boolean(a.before)) - Number(Boolean(b.before)))) await putBack(db, change)
  } catch (error) {
    if (!/constraint/i.test(String((error as Error).message))) throw error
    return keep(later)
  }
  for (const { table, before, after } of changes) {
    if (before || !after) continue
    const id = after.id && text(after.id)
    if (table === 'transactions') {
      if (await db.transactionAnnotation.count({ where: { transactionId: id } }) || await db.ownerCorrection.count({ where: { OR: [{ eventId: id }, { value: id }] } })) return keep(later)
      await db.classification.deleteMany({ where: { transactionId: id } })
      await db.hiddenTransaction.deleteMany({ where: { transactionId: id } })
      await db.matchDecision.deleteMany({ where: { loserId: id } })
    }
    if (table === 'accounts' && (await db.ownerCorrection.count({ where: { value: id } }) || await db.recurringCharge.count({ where: { accountId: id } }))) return keep('这个账户已经在用')
  }
  const broken = await db.$queryRawUnsafe<{ table: string }[]>('PRAGMA foreign_key_check')
  if (broken.length) return keep(changes.some(change => change.table === 'accounts') ? '这个账户已经在用' : '有别的记录关联了它，请先处理那条记录')
  await db.$executeRawUnsafe('RELEASE undo')
  return null
}

/** The payments these rows belong to, and those that have to be read from their files again. */
export function touched(changes: RowChange[]) {
  const ids = new Set<string>()
  const rebuilt = new Set<string>()
  for (const { table, before, after } of changes) {
    const row = (after ?? before)!
    if (table === 'transaction_annotations' || table === 'postings') ids.add(text(row.transactionId))
    if (table === 'transactions') ids.add(text(row.id))
    if (table === 'match_decisions') ids.add(text(row.winnerId)).add(text(row.loserId))
    if (table === 'owner_corrections') rebuilt.add(text(row.eventId))
    if (table === 'loan_choices') ids.add(text(row.transactionId))
  }
  return { ids: [...ids], rebuilt: [...rebuilt] }
}
