import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseHash } from './auth'
import { createKey, storeKey } from './modules/settings/ai-key'

/**
 * The hash of the owner's password. LEDGER_PASSWORD_HASH wins. Otherwise it is in a file beside the other secrets, which
 * the first visit of the page creates. Restoring a database backup does not change it.
 */
export class OwnerPassword {
  private constructor(private readonly path: string, private current: string | null, readonly fixed: boolean) {}

  static async load(env = process.env) {
    const path = resolve(env.LEDGER_DATA_DIR ?? './data', 'secrets/owner-password')
    const set = env.LEDGER_PASSWORD_HASH?.trim()
    if (set) {
      if (!parseHash(set)) throw new Error('Configure LEDGER_PASSWORD_HASH using the password command')
      return new OwnerPassword(path, set, true)
    }
    return new OwnerPassword(path, await stored(path), false)
  }

  /** null until somebody chose a password */
  get hash() { return this.current }

  /** False when the file is there already. Its password then counts. */
  async create(hash: string) {
    const created = await createKey(this.path, hash)
    this.current = created ? hash : await stored(this.path)
    return created
  }

  async replace(hash: string) {
    await storeKey(this.path, hash)
    this.current = hash
  }
}

async function stored(path: string) {
  let hash: string
  try {
    hash = (await readFile(path, 'utf8')).trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  // A damaged file must not open the setup page for everybody.
  if (!parseHash(hash)) throw new Error('The file secrets/owner-password is damaged. Remove it to choose a new password')
  return hash
}
