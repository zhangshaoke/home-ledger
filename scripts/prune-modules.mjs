/**
 * Removes from a folder made by `pnpm deploy --prod` what the program does not need at run time.
 *
 *   node scripts/prune-modules.mjs DIR
 *
 * pnpm also installs optional peers. For @prisma/client that is the whole command line tool, 300 MB with a package under the EPL.
 * The fonts of pdfjs-dist, one family under the GPL, are for drawing pages, and the ledger only reads the text of a PDF.
 */
import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { needed } from './notices.mjs'

const root = realpathSync(resolve(process.argv[2]))
const store = join(root, 'node_modules', '.pnpm')
if (!existsSync(store)) throw new Error('Usage: prune-modules.mjs DIR, a folder with node_modules/.pnpm')
const kept = needed(root)
const folders = new Set([...kept.values()].map(({ path }) => path).filter(path => path.startsWith(store + sep)).map(path => path.slice(store.length + 1).split(sep)[0]))
let removed = 0
for (const name of readdirSync(store)) {
  if (name === 'node_modules' || name === 'lock.yaml' || folders.has(name)) continue
  rmSync(join(store, name), { recursive: true })
  removed++
}
// Links to what is gone.
for (const base of [join(root, 'node_modules'), join(store, 'node_modules'), ...[...folders].map(name => join(store, name, 'node_modules'))]) {
  if (!existsSync(base)) continue
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const path = join(base, entry.name)
    if (entry.isSymbolicLink() && !existsSync(path)) rmSync(path)
    if (entry.isDirectory() && entry.name.startsWith('@')) for (const scoped of readdirSync(path)) if (!existsSync(join(path, scoped))) rmSync(join(path, scoped))
  }
}
for (const { path, info } of kept.values()) {
  if (info.name === 'pdfjs-dist') for (const part of ['standard_fonts', 'web', 'types', 'image_decoders']) rmSync(join(path, part), { recursive: true, force: true })
}
console.log(`${folders.size} packages kept, ${removed} removed`)
