import { constants } from 'node:fs'
import { chmod, copyFile, link, lstat, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { replaceFile, syncPath } from '../files'
import { backup, databasePath, verifyCopy } from './backup'

// Invoked under the exclusive process lock by deploy/maintenance, or by the desktop app after it stopped the service.
export async function restore(database: string, source: string) {
  if (resolve(database) === resolve(source)) throw new Error('Select a separate backup file')
  verifyCopy(source)
  const suffix = randomUUID()
  const staging = `${database}.restore-${suffix}.tmp`
  const previous = `${database}.replaced-${suffix}`
  await copyFile(source, staging, constants.COPYFILE_EXCL)
  try {
    await chmod(staging, 0o600)
    verifyCopy(staging)
    await syncPath(staging)
    const exists = await existsAt(database)
    // The service lock is held by the command wrapper. Keep the old files byte-for-byte
    // without opening them, since opening SQLite may mutate or remove their journals.
    const sidecars = ['-wal', '-shm', '-journal']
    const moved: string[] = []
    try {
      if (exists) await link(database, previous)
      for (const sidecar of sidecars) {
        if (await existsAt(database + sidecar)) {
          await replaceFile(database + sidecar, previous + sidecar)
          moved.push(sidecar)
        }
      }
      await syncPath(dirname(database))
      await replaceFile(staging, database)
    } catch (error) {
      for (const sidecar of moved.reverse()) await replaceFile(previous + sidecar, database + sidecar)
      throw error
    }
    await syncPath(dirname(database))
    return exists || moved.length ? previous : null
  } finally {
    await rm(staging, { force: true })
  }
}

async function existsAt(path: string) {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function main() {
  const [command, path] = process.argv.slice(2)
  const database = databasePath()
  if (command === 'backup') {
    console.log(await backup(database, process.env.LEDGER_BACKUP_DIR ?? resolve(dirname(database), 'backups')))
  } else if (command === 'restore' && path && process.env.LEDGER_RESTORE_LOCKED === '1') {
    const previous = await restore(database, path)
    console.log(previous ? `Previous database preserved at ${previous}` : 'Database restored')
  } else {
    throw new Error('Use the maintenance command')
  }
}

if (require.main === module) {
  void main().catch(() => {
    console.error('Maintenance failed. Check the file, integrity and service locks.')
    process.exitCode = 1
  })
}
