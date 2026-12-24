import Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replaceFile, syncPath } from '../files'
import { addDays, localClock } from './calendar'

export function databasePath(url = process.env.DATABASE_URL ?? 'file:./dev.db') {
  const written = url.slice(5)
  // Prisma opens the path as it is written. The folder of a user can have a # or a % in its name.
  if (url.startsWith('file:') && !/^\/\/|\?/.test(written) && isAbsolute(written) && existsSync(dirname(written))) return resolve(written)
  if (!url.startsWith('file:') || /[?#]/.test(url)) throw new Error('Backup requires a local database file')
  return url.startsWith('file://') ? fileURLToPath(url) : resolve(decodeURIComponent(url.slice(5)))
}

export function verifyCopy(path: string) {
  const copy = new Database(path, { readonly: true, fileMustExist: true })
  try {
    const checks = copy.pragma('integrity_check') as { integrity_check: string }[]
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok') throw new Error('Backup integrity check failed')
    if (!copy.prepare("SELECT 1 FROM sqlite_schema WHERE name = '_prisma_migrations' AND type = 'table'").get()) {
      throw new Error('Backup is missing the ledger migration table')
    }
  } finally {
    copy.close()
  }
}

export async function backup(database: string, directory: string, now = new Date()) {
  const { date } = localClock(now)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const name = `ledger-${date}-${randomUUID()}.db`
  const destination = join(directory, name)
  const temporary = `${destination}.tmp`
  const source = new Database(database, { readonly: true, fileMustExist: true, timeout: 5000 })
  const started = Date.now()
  try {
    const reservation = await open(temporary, 'wx', 0o600)
    await reservation.close()
    await source.backup(temporary, {
      progress() {
        if (Date.now() - started > 120_000) throw new Error('Backup time limit exceeded')
        return 256
      },
    })
    const snapshot = new Database(temporary, { fileMustExist: true })
    try {
      if (snapshot.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') throw new Error('Backup is not standalone')
    } finally {
      snapshot.close()
    }
    verifyCopy(temporary)
    await syncPath(temporary)
    await replaceFile(temporary, destination)
    await syncPath(directory)
  } finally {
    source.close()
    for (const suffix of ['', '-wal', '-shm', '-journal']) await rm(temporary + suffix, { force: true })
  }
  const cutoff = addDays(date, -29)
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !/^ledger-\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.db$/.test(entry.name)) continue
    if (entry.name.slice(7, 17) < cutoff && entry.name !== name) await rm(join(directory, entry.name), { force: true })
  }
  return destination
}
