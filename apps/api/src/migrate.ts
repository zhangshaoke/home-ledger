import Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { databasePath } from './jobs/backup'

const table = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                    TEXT PRIMARY KEY NOT NULL,
    "checksum"              TEXT NOT NULL,
    "finished_at"           DATETIME,
    "migration_name"        TEXT NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        DATETIME,
    "started_at"            DATETIME NOT NULL DEFAULT current_timestamp,
    "applied_steps_count"   INTEGER UNSIGNED NOT NULL DEFAULT 0
)`

/**
 * Applies the migrations of the image before web starts. `prisma migrate deploy` asks SQLite for exclusive use of the
 * file, which it never gets while the worker has it open. This needs only an ordinary write transaction and keeps
 * Prisma's own history table, so both can be used on the same file.
 */
export function migrate(file: string, directory = resolve('prisma/migrations'), waitMs = 60_000) {
  const db = new Database(file, { timeout: waitMs })
  try {
    // A database in WAL mode stays in it. Changing the mode would need exclusive use.
    if (db.pragma('journal_mode', { simple: true }) !== 'wal') db.pragma('journal_mode = WAL')
    return db.transaction(() => {
      db.exec(table)
      const history = db.prepare('SELECT migration_name AS name, finished_at AS finished FROM _prisma_migrations WHERE rolled_back_at IS NULL')
        .all() as { name: string; finished: unknown }[]
      const failed = history.find(row => row.finished === null)
      if (failed) throw new Error(`Migration ${failed.name} did not finish earlier`)
      const known = new Set(history.map(row => row.name))
      const pending = readdirSync(directory).sort().filter(name => !known.has(name) && existsSync(join(directory, name, 'migration.sql')))
      const insert = db.prepare(`INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
        VALUES (?, ?, ?, ?, ?, 1)`)
      for (const name of pending) {
        const sql = readFileSync(join(directory, name, 'migration.sql'))
        const started = Date.now()
        db.exec(sql.toString())
        insert.run(randomUUID(), createHash('sha256').update(sql).digest('hex'), name, started, Date.now())
      }
      return pending
    }).immediate()
  } finally {
    db.close()
  }
}

if (require.main === module) {
  try {
    const applied = migrate(databasePath())
    console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'No pending migrations')
  } catch (error) {
    console.error('Migration failed.', (error as Error).message)
    process.exitCode = 1
  }
}
