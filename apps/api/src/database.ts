import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from './generated/client'

export const schemaVersion = '20261224120000_open_source'

export async function connect(url = process.env.DATABASE_URL ?? 'file:./dev.db') {
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) })
  await db.$queryRawUnsafe('PRAGMA busy_timeout = 5000')
  await db.$queryRawUnsafe('PRAGMA journal_mode = WAL')
  await db.$queryRawUnsafe('PRAGMA foreign_keys = ON')
  return db
}

export async function checkSchema(db: PrismaClient) {
  const versions = await db.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
    ORDER BY finished_at DESC, migration_name DESC LIMIT 1
  `
  if (versions[0]?.migration_name !== schemaVersion) throw new Error('Unexpected ledger schema version')
}

export async function retryWrite<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      const code = (error as { code?: string }).code
      if (attempt === 2 || !['SQLITE_BUSY', 'P1008', 'P2034', 'P2002'].includes(code ?? '')) throw error
      await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)))
    }
  }
}
