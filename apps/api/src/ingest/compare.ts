import Database from 'better-sqlite3'
import { existsSync, readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { join, resolve } from 'node:path'
import { parseInWorker } from './imports'
import type { BillRow, Statement } from './parser'

type Read = typeof parseInWorker

/** What the ids of the rows are made of, and everything else that is stored. Later versions add the folder that read the file. */
const stored = (statement: Statement) => ({ ...statement, provider: undefined, rows: statement.rows.map(row => JSON.stringify(row)) })
function missing(from: BillRow[], others: BillRow[]) {
  const left = others.map(row => JSON.stringify(row))
  return from.filter(row => {
    const at = left.indexOf(JSON.stringify(row))
    if (at >= 0) left.splice(at, 1)
    return at < 0
  }).length
}

/** Reads every stored original with both versions. The database is only asked for the names of the files. */
export async function compareOriginals(dataDir: string, old: Read, now: Read) {
  const counts = { files: 0, same: 0, different: 0, 'refused by both': 0, 'not checked, has a password': 0, 'original is gone': 0, 'rows the same': 0, 'rows only in the old version': 0, 'rows only in the new version': 0 }
  const db = new Database(join(dataDir, 'ledger.db'), { readonly: true, fileMustExist: true })
  let batches: { id: string; filename: string }[]
  try {
    batches = db.prepare('SELECT id, filename FROM import_batches ORDER BY id').all() as typeof batches
  } finally {
    db.close()
  }
  for (const { id, filename } of batches) {
    counts.files++
    const path = join(dataDir, 'originals', id)
    if (!existsSync(path)) { counts['original is gone']++; continue }
    const bytes = readFileSync(path)
    const [before, after] = await Promise.all([old(filename, bytes), now(filename, bytes)])
    // Nobody types a password here. Of an archive, the files that open are compared, and the others are counted.
    const locked = (result: typeof before) => 'error' in result ? result.passwordRequired : Boolean(result.locked?.length)
    if (locked(before) && locked(after)) counts['not checked, has a password']++
    if ('error' in before || 'error' in after) {
      if ('error' in before && 'error' in after) {
        if (!locked(before) || !locked(after)) counts[before.error === after.error ? 'refused by both' : 'different']++
      } else counts.different++
      continue
    }
    const [a, b] = [before, after].map(({ files }) => files.map(({ hash, statement }) => ({ hash, ...stored(statement) })))
    counts[isDeepStrictEqual(a, b) ? 'same' : 'different']++
    const rows = [before, after].map(({ files }) => files.flatMap(file => file.statement.rows))
    const gone = missing(rows[0], rows[1])
    counts['rows only in the old version'] += gone
    counts['rows the same'] += rows[0].length - gone
    counts['rows only in the new version'] += missing(rows[1], rows[0])
  }
  return counts
}

/**
 * Shows on the machine of the owner that this version reads every file of the books as an older one did. Counts only, nothing is stored.
 *
 *   pnpm --filter @ledger/api compare-originals DATA_DIR OLD_CHECKOUT
 *
 * DATA_DIR has ledger.db and originals. A copy of it, such as a backup, is enough. OLD_CHECKOUT is the code of the older version after `pnpm build`.
 */
async function main([dataDir, checkout]: string[]) {
  if (!dataDir || !checkout) throw new Error('Usage: compare-originals DATA_DIR OLD_CHECKOUT')
  const old = (await import(resolve(checkout, 'apps/api/dist/ingest/imports.js'))) as { parseInWorker: Read }
  const counts = await compareOriginals(resolve(dataDir), old.parseInWorker, parseInWorker)
  for (const [name, count] of Object.entries(counts)) console.log(`${name}: ${count}`)
  if (counts.different) process.exitCode = 1
}

if (require.main === module) main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed')
  process.exitCode = 1
})
