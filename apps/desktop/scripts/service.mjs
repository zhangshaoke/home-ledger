// Puts what the app starts into resources/<platform>-<arch>: the built service with only the packages it needs, the page
// and Node. Run `pnpm build` in the root first. Usage: node scripts/service.mjs [darwin|win32] [arm64|x64]
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { needed } from '../../../scripts/notices.mjs'

const [platform = process.platform, arch = process.arch] = process.argv.slice(2)
const root = resolve(import.meta.dirname, '../../..')
const api = join(root, 'apps/api')
const out = resolve(import.meta.dirname, '../resources', `${platform}-${arch}`)

// The same version as the image, with the checksums of https://nodejs.org/dist/v22.23.2/SHASUMS256.txt
const version = '22.23.2'
const archives = {
  'darwin-arm64': ['darwin-arm64.tar.xz', '5eff7a9011895aae3f29d06f167b84a62b028a591370c7cafb59103559fd26e1'],
  'darwin-x64': ['darwin-x64.tar.xz', '96dff79f4e19a78715da559ec7cac2028f4985a175ea0c3454625a269c21deb7'],
  'win32-x64': ['win-x64.zip', '1177b4137ba5adaa56354ae40f1080c7450e8ae09cecb47da459d1c52ac99f97'],
}
if (readFileSync(join(root, '.node-version'), 'utf8').trim() !== version) throw new Error('Update the version of Node here too')
const archive = archives[`${platform}-${arch}`]
if (!archive) throw new Error(`Not supported: ${platform}-${arch}`)
for (const built of [join(api, 'dist/main.js'), join(root, 'apps/web/dist/index.html')]) if (!existsSync(built)) throw new Error('Run pnpm build first')

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
// Beside the result: pnpm on Windows cannot deploy to another drive.
mkdirSync(dirname(out), { recursive: true })
const temporary = realpathSync(mkdtempSync(join(dirname(out), '.temporary-')))
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
// pnpm is a script on Windows, which only a shell can start. Every argument is ours.
const pnpm = (args, cwd) => execFileSync(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })

try {
  console.log('Service')
  const deployed = join(temporary, 'api')
  pnpm(['--filter', '@ledger/api', 'deploy', '--prod', '--legacy', '--config.node-linker=hoisted', '--ignore-scripts', deployed], root)
  const service = join(out, 'service')
  cpSync(join(api, 'dist'), join(service, 'dist'), { recursive: true, filter: keepFile })
  cpSync(join(api, 'prisma/migrations'), join(service, 'prisma/migrations'), { recursive: true })
  writeFileSync(join(service, 'package.json'), JSON.stringify({ name: 'home-ledger-service', private: true }) + '\n')
  cpSync(join(root, 'apps/web/dist'), join(out, 'web'), { recursive: true })

  // The same packages as in the image, without optional peers like the Prisma CLI. As plain folders, because an installer
  // for Windows has no links. The download tool of better-sqlite3 is only for the next step.
  const sqliteFile = join(deployed, 'node_modules/better-sqlite3/package.json')
  const sqliteInfo = readJson(sqliteFile)
  delete sqliteInfo.dependencies['prebuild-install']
  writeFileSync(sqliteFile, JSON.stringify(sqliteInfo, null, 2))
  for (const { path, info } of needed(deployed).values()) {
    if (!path.startsWith(deployed)) throw new Error(`${info.name} is missing in the copy`)
    if (!info.name.startsWith('@types/')) copyPackage(path, path.slice(deployed.length + 1), info.name)
  }

  console.log('SQLite')
  // Its official build for exactly this Node, also for another system than this one.
  const sqlite = join(service, 'node_modules/better-sqlite3')
  execFileSync(process.execPath, [join(deployed, 'node_modules/prebuild-install/bin.js'), '--runtime', 'node', '--target', version, '--platform', platform, '--arch', arch],
    { cwd: sqlite, stdio: 'inherit' })
  rmSync(join(sqlite, 'build/Release/test_extension.node'), { force: true })

  console.log('Node')
  const [name, checksum] = archive
  const folder = `node-v${version}-${name.replace(/\.(tar\.xz|zip)$/, '')}`
  const response = await fetch(`https://nodejs.org/dist/v${version}/node-v${version}-${name}`)
  if (!response.ok) throw new Error(`Node download: ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== checksum) throw new Error('Wrong checksum of Node')
  writeFileSync(join(temporary, name), bytes)
  const binary = platform === 'win32' ? 'node.exe' : 'bin/node'
  const unpack = [`${folder}/${binary}`, `${folder}/LICENSE`]
  // The tar of Windows and of macOS reads both kinds of archive. Git for Windows brings another one.
  execFileSync(process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar', ['-xf', name, ...unpack], { cwd: temporary, stdio: 'inherit' })
  mkdirSync(join(out, 'node'))
  renameOrCopy(join(temporary, folder, binary), join(out, 'node', basename(binary)))
  renameOrCopy(join(temporary, folder, 'LICENSE'), join(out, 'node/LICENSE'))
  if (platform !== 'win32') chmodSync(join(out, 'node/node'), 0o755)

  console.log('Licenses')
  const modules = join(service, 'node_modules')
  execFileSync(process.execPath, [join(root, 'scripts/notices.mjs'), '--out', join(out, 'THIRD-PARTY-NOTICES.txt'), '--tree', modules,
    '--package', join(root, 'apps/web'), '--text', `Node.js=${join(out, 'node/LICENSE')}`], { stdio: 'inherit' })
  // Some packages state their license only there.
  for (const file of readdirSync(modules, { recursive: true })) if (/(?:^|[\\/])readme[^\\/]*$/i.test(file)) rmSync(join(modules, file), { recursive: true, force: true })
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
console.log(`${out}: ${Math.round(size(out).bytes / 1e6)} MB in ${size(out).files} files`)

/** Without sources, types, maps and documents. Licenses always stay. */
function keepFile(path) {
  const file = basename(path)
  if (/^(?:licen[cs]e|copying|notice|copyright|unlicense|authors|readme)/i.test(file)) return true
  return !/\.(?:map|md|markdown|ts|mts|cts|tsx|flow|yml|tgz)$/i.test(file) && !/^(?:\.github|\.package-lock\.json|\.bin)$/.test(file)
}
function copyPackage(from, path, name) {
  const left = {
    '@prisma/client': file => /^runtime[\\/](?!client\.js$|index-browser\.js$|query_compiler_fast_bg\.sqlite\.(?:js|wasm-base64\.js)$)./.test(file) || file === 'scripts',
    'better-sqlite3': file => /^(?:deps|src|build|binding\.gyp)(?:[\\/]|$)/.test(file),
    exceljs: file => /^dist[\\/](?!LICENSE)/.test(file),
    // Only text is read from a PDF. pdf.mjs loads the worker beside it.
    'pdfjs-dist': file => /^(?:build|cmaps|iccs|image_decoders|standard_fonts|types|wasm|web)(?:[\\/]|$)/.test(file) || /^legacy[\\/](?!build$|build[\\/]pdf(?:\.worker)?\.mjs$)/.test(file),
    rxjs: file => /^(?:src|dist[\\/](?:esm|esm5|bundles|types))(?:[\\/]|$)/.test(file),
  }[name] ?? (() => false)
  cpSync(from, join(out, 'service', path), {
    recursive: true, dereference: true, filter: source => {
      const file = source.slice(from.length + 1)
      return !file || file !== 'node_modules' && keepFile(source) && !left(file)
    },
  })
}
function renameOrCopy(from, to) {
  try { renameSync(from, to) } catch { cpSync(from, to) }
}
function size(path) {
  if (!statSync(path).isDirectory()) return { bytes: statSync(path).size, files: 1 }
  return readdirSync(path).map(name => size(join(path, name))).reduce((sum, item) => ({ bytes: sum.bytes + item.bytes, files: sum.files + item.files }), { bytes: 0, files: 0 })
}
