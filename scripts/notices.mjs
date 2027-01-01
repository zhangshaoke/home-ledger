/**
 * Writes the licenses of everything that is shipped into one file, and stops when one does not fit a program under the MIT license.
 *
 *   node scripts/notices.mjs --out FILE [--tree DIR]... [--package DIR]... [--text NAME=FILE]...
 *
 * --tree     a folder with node_modules that is shipped as it is. Every package in it counts, needed or not.
 * --package  a package that is compiled into one file, such as the web page. Its dependencies are followed.
 * --text     the license of something that does not come from npm, such as the runtime.
 *
 * The files in third-party/ are always added. They are about code and names that were taken into this repository.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const allowed = new Set(['MIT', 'MIT-0', 'MIT/X11', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BlueOak-1.0.0',
  'Unlicense', 'CC0-1.0', 'Zlib', 'Python-2.0'])

/** "(A OR B) AND C", as in package.json. One allowed name is enough for OR, all of them are needed for AND. */
export function fits(expression) {
  const tokens = expression.replaceAll(/[()]/g, ' $& ').trim().split(/\s+/)
  const word = name => tokens[0]?.toUpperCase() === name && Boolean(tokens.shift())
  const single = () => {
    const token = tokens.shift()
    if (token !== '(') return allowed.has(token)
    const inner = either()
    if (tokens.shift() !== ')') throw new Error('Unreadable license: ' + expression)
    return inner
  }
  const all = () => {
    let result = single()
    while (word('AND')) result = single() && result
    return result
  }
  const either = () => {
    let result = all()
    while (word('OR')) result = all() || result
    return result
  }
  const result = either()
  return result && !tokens.length
}

const read = file => JSON.parse(readFileSync(file, 'utf8'))

/** Every package below a folder, each real folder once. */
function installed(root, found = new Map()) {
  const visit = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const path = join(folder, entry.name)
      if (basename(folder) === 'node_modules' || basename(dirname(folder)) === 'node_modules' && basename(folder).startsWith('@')) {
        if (existsSync(join(path, 'package.json'))) add(found, path)
      }
      visit(path)
    }
  }
  visit(root)
  return found
}

function add(found, path) {
  const real = realpathSync(path)
  const info = read(join(real, 'package.json'))
  if (!info.name || !info.version || info.name.startsWith('@ledger/')) return false
  const key = `${info.name}@${info.version}`
  if (found.has(key)) return false
  found.set(key, { path: real, info })
  return true
}

/** The dependencies of a package as Node finds them, without optional peers. */
export function needed(from, found = new Map()) {
  const real = realpathSync(from)
  const info = read(join(real, 'package.json'))
  const peers = Object.entries(info.peerDependencies ?? {}).filter(([name]) => !info.peerDependenciesMeta?.[name]?.optional)
  for (const [name, wanted] of Object.entries({ ...info.dependencies, ...info.optionalDependencies, ...Object.fromEntries(peers) })) {
    let folder = real
    while (!existsSync(join(folder, 'node_modules', name, 'package.json')) && dirname(folder) !== folder) folder = dirname(folder)
    const path = join(folder, 'node_modules', name)
    if (!existsSync(join(path, 'package.json'))) {
      if (info.dependencies?.[name]) throw new Error(`${name} ${wanted} of ${info.name} is not installed`)
      continue
    }
    if (add(found, path) || name.startsWith('@ledger/')) needed(path, found)
  }
  return found
}

function licenseName({ license, licenses }) {
  if (license) return typeof license === 'string' ? license : license.type
  return licenses?.map(item => item.type ?? item).join(' OR ') || 'unknown'
}

/** Files inside a package can stand under licenses of their own, for example fonts. */
function licenseTexts(root) {
  const texts = []
  const visit = (folder, prefix) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const name = prefix + entry.name
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') visit(join(folder, entry.name), name + '/')
      } else if (/^(?:licen[cs]e|copying|notice|unlicense|copyright)(?![a-z])|\.licen[cs]es?\.txt$/i.test(entry.name) && !/\.(?:[cm]?[jt]s|json|map)$/.test(entry.name)) {
        texts.push({ name, text: readFileSync(join(folder, entry.name), 'utf8').replaceAll('\r\n', '\n').trim() })
      }
    }
  }
  visit(root, '')
  if (texts.length) return texts
  const readme = readdirSync(root).find(name => /^readme/i.test(name))
  const section = readme && readFileSync(join(root, readme), 'utf8').match(/^#+\s*licen[cs]e[\s\S]*|^licen[cs]e\s*\n[-=]+[\s\S]*/im)?.[0].trim()
  return section ? [{ name: readme, text: section }] : []
}

export function notices({ trees = [], packages = [], texts = [] }) {
  const found = new Map()
  for (const tree of trees) installed(resolve(tree), found)
  for (const item of packages) needed(resolve(item), found)
  const problems = []
  const list = []
  const groups = new Map()
  const group = (user, name, text) => {
    const key = createHash('sha256').update(text.replaceAll(/\s+/g, ' ')).digest('hex')
    if (!groups.has(key)) groups.set(key, { text, users: [] })
    groups.get(key).users.push(user + (/^licen[cs]e|^readme/i.test(name) && !name.includes('/') ? '' : ` (${name})`))
  }
  for (const [key, { path, info }] of [...found].sort(([a], [b]) => a < b ? -1 : 1)) {
    const license = licenseName(info)
    if (!fits(license)) problems.push(`${key}: ${license}`)
    const source = typeof info.repository === 'string' ? info.repository : info.repository?.url ?? info.homepage ?? ''
    list.push(`${key}  ${license}  ${source.replace(/^git\+/, '').replace(/\.git$/, '')}`.trim())
    const own = licenseTexts(path)
    if (!own.length) {
      const author = typeof info.author === 'string' ? info.author : info.author?.name
      group(key, 'LICENSE', `The package has no license file. Its package.json says: ${license}${author ? `, by ${author.replace(/\s*<[^>]*>/, '')}` : ''}.`)
    }
    for (const { name, text } of own) {
      if (name.includes('/') && /GNU (?:Lesser |Affero |Library )?General Public License/i.test(text)) problems.push(`${key}: ${name} is under a GNU license`)
      group(key, name, text)
    }
  }
  for (const [name, text] of texts) group(name, 'LICENSE', text.trim())
  const line = '='.repeat(80)
  const text = ['Third-party software in Home Ledger', '', 'Home Ledger itself is under the MIT license, see LICENSE.',
    'It contains the software below. Each part stays under its own license.', '', ...texts.map(([name]) => name), ...list, '',
    ...[...groups.values()].flatMap(item => [line, item.users.join('\n'), line, '', item.text, ''])].join('\n')
  return { text, problems, count: list.length }
}

/** What was taken from other projects into this repository. */
export const taken = (folder = join(import.meta.dirname, '../third-party')) =>
  readdirSync(folder).filter(name => name.endsWith('.txt')).sort().map(name => [basename(name, '.txt'), readFileSync(join(folder, name), 'utf8')])

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, tree: { type: 'string', multiple: true }, package: { type: 'string', multiple: true }, text: { type: 'string', multiple: true },
  } })
  if (!values.out || !values.tree && !values.package) throw new Error('Usage: notices.mjs --out FILE [--tree DIR] [--package DIR] [--text NAME=FILE]')
  const { text, problems, count } = notices({ trees: values.tree, packages: values.package, texts: [...taken(), ...(values.text ?? []).map(item => {
    const at = item.indexOf('=')
    return [item.slice(0, at), readFileSync(item.slice(at + 1), 'utf8')]
  })] })
  if (problems.length) {
    console.error('These licenses do not fit. Remove the package or decide on it in scripts/notices.mjs:\n' + problems.join('\n'))
    process.exit(1)
  }
  writeFileSync(values.out, text)
  console.log(`${count} packages written to ${values.out}`)
}
