// Writes the list of the folders in src/ingest/providers, so that a new bank needs no other change. `pnpm generate` runs it.
const { existsSync, mkdirSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '../src/ingest/providers')
const names = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== 'generated').map(entry => entry.name).sort()
// The formats of version 1.0, see stored.ts. There will be no more of them.
const isStored = name => existsSync(join(root, name, 'stored.ts'))
for (const name of names) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(name)) throw new Error(`${name}: a folder is named <bank>-<product>-<file>`)
  if (!existsSync(join(root, name, 'provider.ts')) && !isStored(name)) throw new Error(`${name} has no provider.ts`)
}
mkdirSync(join(root, 'generated'), { recursive: true })
const list = (stored) => names.flatMap((name, i) => isStored(name) === stored ? [`p${i}`] : []).join(', ')
writeFileSync(join(root, 'generated/list.ts'), ["import type { Provider } from '../contract'", "import type { StoredProvider } from '../stored'",
  ...names.map((name, i) => `import p${i} from '../${name}/${isStored(name) ? 'stored' : 'provider'}'`),
  '', `export const providers: Provider[] = [${list(false)}]`, `export const stored: StoredProvider[] = [${list(true)}]`, ''].join('\n'))
