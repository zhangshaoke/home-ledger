import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { copyFile, mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { checkSchema } from '../../database'
import { PrismaClient } from '../../generated/client'
import { migrate } from '../../migrate'
import { version } from '../../version'
import { hideLoans } from '../loans/books'
import { compare, readBooks } from './compare'
import { journal, lackOf } from './journal'

const counted = (names: string[]) => {
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => `${name} ${count}`).join(', ') || 'none'
}

const usage = 'Usage: check-books FILE'
const refused = 'This is the file of a running ledger, or was copied from one. Take a daily backup'
/** Whether the file is in the mode of a running ledger. SQLite would write beside it even for reading, and newer rows can be in another file. */
async function running(path: string) {
  const file = await open(path, 'r')
  try {
    const { buffer } = await file.read(Buffer.alloc(20), 0, 20, 0)
    return buffer[18] === 2 || buffer[19] === 2
  } finally {
    await file.close()
  }
}

/**
 * Compares the journal with the figures of the page on a copy of real books. It prints counts and kinds only: no amount, name, number or day.
 *
 *   pnpm --filter @ledger/api check-books FILE
 *
 * FILE is one of the daily backups, also of an earlier version. It is only read: what is compared is a copy of it in a private temporary
 * folder, which gets the tables of this version and is removed at the end. No job, mail or request starts.
 */
async function main([file]: string[]) {
  if (!file) throw new Error(usage)
  const path = resolve(file)
  if (await running(path)) throw new Error(refused)
  const folder = await mkdtemp(join(tmpdir(), 'ledger-check-'))
  try {
    const copy = join(folder, 'copy.db')
    await copyFile(path, copy)
    await comparison(copy, migrate(copy).length)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

async function comparison(copy: string, migrations: number) {
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: 'file:' + copy, readonly: true, fileMustExist: true }) })
  try {
    await checkSchema(db)
    const all = await readBooks(db)
    const books = hideLoans(all)
    const start = performance.now()
    const entries = journal(books)
    const made = performance.now()
    const { figures, differences, expected } = await compare(books, entries)
    const different = Object.values(differences).reduce((sum, count) => sum + count, 0)
    console.log(`Home Ledger ${version}`)
    if (migrations) console.log(`New tables, on a temporary copy only: ${migrations} step${migrations > 1 ? 's' : ''}`)
    console.log(`Read: ${books.rows.length} payments, ${books.accounts.length} accounts, ${books.snapshots.length} balances, ${books.positions.length} holdings`)
    if (all.loans.list.length) console.log(`Left out: ${all.loans.list.length} loans`)
    console.log(`Entries: ${counted(entries.map(({ kind }) => kind))}`)
    console.log(`Other sides: ${counted(entries.flatMap(({ lines }) => [...new Set(lines.flatMap(line => line.book === 'equity' ? [line.id] : []))]))}`)
    console.log(`Not zero: ${counted(entries.filter(({ lines }) => lackOf(lines).length).map(({ kind }) => kind))}`)
    console.log(`Time: entries ${Math.round(made - start)} ms, comparison ${Math.round(performance.now() - made)} ms`)
    console.log(`Figures compared: ${figures}`)
    console.log(`Expected differences: ${expected}`)
    console.log(`Other differences: ${different}${different ? ` (${Object.entries(differences).map(([kind, count]) => `${kind} ${count}`).join(', ')})` : ''}`)
    if (different) process.exitCode = 1
  } finally {
    await db.$disconnect()
  }
}

main(process.argv.slice(2)).catch((error: Error & { code?: string }) => {
  // The message of a database error can hold data of the books.
  const own = [usage, refused, 'Unexpected ledger schema version'].includes(error.message)
  console.error(own ? error.message : `The books cannot be compared (${error.code ?? error.name})`)
  process.exitCode = 2
})
