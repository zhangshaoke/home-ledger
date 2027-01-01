import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findings } from './check-public.mjs'
import { fits, notices, taken } from './notices.mjs'
import { statementFiles } from '../apps/web/src/statement-files.ts'

const folder = t => {
  const path = mkdtempSync(join(tmpdir(), 'ledger-scripts-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('knows which licenses fit', () => {
  for (const name of ['MIT', '(MIT OR GPL-3.0-or-later)', 'MIT and ISC', '(MIT AND Zlib)', 'GPL-2.0 OR (MIT AND ISC)']) assert.equal(fits(name), true, name)
  for (const name of ['GPL-3.0', 'EPL-2.0', 'unknown', 'MIT AND GPL-2.0', 'SEE LICENSE IN LICENSE.md', 'MIT ISC']) assert.equal(fits(name), false, name)
})

test('takes over the licenses of code that a package has copied into itself', t => {
  const root = folder(t)
  const vendor = join(root, 'node_modules/synthetic/dist/vendor')
  mkdirSync(vendor, { recursive: true })
  writeFileSync(join(root, 'node_modules/synthetic/package.json'), JSON.stringify({ name: 'synthetic', version: '1.0.0', license: 'MIT' }))
  writeFileSync(join(root, 'node_modules/synthetic/LICENSE'), 'the own license')
  writeFileSync(join(vendor, 'html.LICENSES.txt'), 'the license of the copied code')
  const { text } = notices({ trees: [root] })
  assert.match(text, /the own license/)
  assert.match(text, /the license of the copied code/)
})

test('names every project that something was taken from', () => {
  const texts = taken()
  const { text } = notices({ texts })
  const providers = join(import.meta.dirname, '../apps/api/src/ingest/providers')
  for (const folder of readdirSync(providers, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== 'generated')) {
    // A format of version 1.0 has a stored.ts instead. Each says where its names or its code are from.
    const files = ['provider.ts', 'stored.ts'].map(name => join(providers, folder.name, name)).filter(file => existsSync(file))
    assert.equal(files.length, 1, folder.name)
    const code = readFileSync(files[0], 'utf8')
    assert.match(code, /^\/\/ .*(?:\n\/\/ .*)*(?:third-party\/[\w-]+\.txt|Written for version 1\.0 of this ledger)/, `${folder.name} names no origin`)
    for (const [, file] of code.matchAll(/third-party\/([\w-]+)\.txt/g)) assert.ok(existsSync(join(import.meta.dirname, '../third-party', file + '.txt')), folder.name)
    if (/double-entry-generator/.test(code)) assert.match(code, /third-party\/double-entry-generator\.txt/, folder.name)
  }
  assert.match(text, /^double-entry-generator$/m)
  assert.match(text, /Apache License\s+Version 2\.0/)
})

test('names the file of every bank on the import page and in the guides', () => {
  const root = join(import.meta.dirname, '..')
  const providers = join(root, 'apps/api/src/ingest/providers')
  const read = path => readFileSync(join(root, path), 'utf8')
  const banks = readdirSync(providers, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== 'generated').flatMap(({ name }) => {
    const older = existsSync(join(providers, name, 'stored.ts'))
    const code = readFileSync(join(providers, name, older ? 'stored.ts' : 'provider.ts'), 'utf8')
    const [, bank] = /\bbank: '([^']+)'/.exec(code)
    const [, product] = /\bproduct: '([^']+)'/.exec(code)
    return product === 'wallet' ? [] : [{ name, older, bank, product }]
  })
  assert.ok(banks.length > 20)
  const [pageZh, pageEn, listZh, listEn] = ['docs/statements.zh-CN.md', 'docs/statements.md', 'README.zh-CN.md', 'README.md'].map(read)
  for (const { name, older, bank, product } of banks) {
    const card = { debit: '储蓄卡', credit: '信用卡', shop: '' }[product]
    const shown = statementFiles.filter(item => item.name.startsWith(bank) && item.name.includes(card))
    assert.ok(shown.some(item => older || item.unconfirmed), `${name}: import page`)
    assert.ok(pageZh.includes(`**${bank}${card}**`), `${name}: Chinese guide`)
    assert.ok(pageEn.includes(product === 'shop' ? `(${bank})**` : `(${bank}) ${product} card**`), `${name}: English guide`)
    assert.match(listZh, new RegExp(`^\\| .*${bank}.*${card}.* \\|`, 'm'), `${name}: Chinese README`)
    assert.ok(listEn.includes(`(${bank})`), `${name}: English README`)
  }
  // Only what version 1.0 read was compared with real files.
  for (const item of statementFiles) assert.ok(item.unconfirmed || ['微信', '支付宝'].includes(item.name) || banks.some(({ older, bank }) => older && item.name.startsWith(bank)), item.name)
})

test('locks the content of every package that does not come from the registry', () => {
  const entries = readFileSync(join(import.meta.dirname, '../pnpm-lock.yaml'), 'utf8').match(/^ {4}resolution: .*$/gm)
  assert.ok(entries.length > 500)
  assert.deepEqual(entries.filter(line => !/integrity: sha512-[\w+/]{86}==/.test(line)), [])
  assert.equal(entries.filter(line => line.includes('tarball: https://cdn.sheetjs.com/')).length, 1)
})

// Put together here, so that this file passes the check itself.
const secrets = {
  'a private key': '-----BEGIN ' + 'PRIVATE KEY-----',
  'an access key': 'sk-' + 'a1b2'.repeat(8),
  'a password hash': 'scrypt:' + 'ab'.repeat(16) + ':' + 'cd'.repeat(64),
  'a mail address': 'somebody' + '@' + 'mail.com',
  'a private address of a network': ['192', '168', '7', '20'].join('.'),
  'a private host name': 'nas.some-net' + '.ts.net',
  'a home folder': '/Users' + '/somebody/data',
  'the number of a bank card': '411111' + '1111111111'.replace(/^1{9}/, '111111111'),
  'the number of an identity card': '110101' + '19900307' + '7571',
  'a mobile number': '139' + '27461850',
}
test('finds each kind of private data and does not print it', t => {
  const root = folder(t)
  for (const [i, text] of Object.values(secrets).entries()) writeFileSync(join(root, `${i}.txt`), `first line\nvalue ${text} end\n`)
  const found = findings(root)
  for (const [i, [what, text]] of Object.entries(secrets).entries()) {
    if (what !== 'the number of a bank card') assert.ok(found.includes(`${i}.txt:2: ${what}`), what)
    assert.ok(!found.join().includes(text), what)
  }
})
test('finds card numbers by their check digit', t => {
  const root = folder(t)
  writeFileSync(join(root, 'a.txt'), ['4539', '1488', '0343', '6467'].join('') + '\n' + ['4539', '1488', '0343', '6468'].join(''))
  assert.deepEqual(findings(root), ['a.txt:1: the number of a bank card'])
})
test('leaves invented and published values alone', t => {
  const root = folder(t)
  writeFileSync(join(root, 'a.txt'), 'http://127.0.0.1 a@example.invalid service@mail.alipay.com vite@7.3.8 0.0.0.0 1.10.0.1.2 /home/node')
  assert.deepEqual(findings(root), [])
})
test('finds private words in texts, names and binary files', t => {
  const root = folder(t)
  writeFileSync(join(root, 'a.txt'), 'one\nThe SecretShop here')
  writeFileSync(join(root, 'secretshop.md'), '')
  writeFileSync(join(root, 'b.png'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from('张测试')]))
  writeFileSync(join(root, 'statement.eml'), '')
  assert.deepEqual(findings(root, ['secretshop', '张测试']).sort(), ['a.txt:2: private word 1', 'b.png:1: private word 2',
    'secretshop.md: private word 1 in the name', 'statement.eml: a kind of file that can hold real data'])
})

test('exports one commit without history and stops for a private word', { skip: process.platform === 'win32' }, t => {
  const root = folder(t)
  const source = join(root, 'source')
  mkdirSync(join(source, 'scripts'), { recursive: true })
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Real Name', '-c', 'user.email=real@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
  for (const name of ['export-public.sh', 'check-public.mjs']) execFileSync('cp', [join(import.meta.dirname, name), join(source, 'scripts', name)])
  git(source, 'init', '--quiet')
  writeFileSync(join(source, '.gitignore'), 'kept.txt\n')
  writeFileSync(join(source, 'kept.txt'), 'tracked although ignored\n')
  git(source, 'add', '--all', '--force')
  git(source, 'commit', '--quiet', '-m', 'one')
  writeFileSync(join(source, 'open.txt'), 'later')
  const words = join(root, 'words')
  const run = (target, word) => {
    writeFileSync(words, word + '\n')
    return spawnSync('sh', [join(source, 'scripts/export-public.sh'), 'HEAD', join(root, target)], { encoding: 'utf8', env: { ...process.env, PRIVATE_WORDS: words } })
  }
  const good = run('good', 'hidden name')
  assert.equal(good.status, 0, good.stderr)
  assert.equal(git(join(root, 'good'), 'log', '--format=%an %ae %cn %ce %ad', '--date=format:%z'), 'Home Ledger noreply@home-ledger.invalid Home Ledger noreply@home-ledger.invalid +0000')
  assert.equal(git(join(root, 'good'), 'rev-parse', 'HEAD^{tree}'), git(source, 'rev-parse', 'HEAD^{tree}'))
  assert.ok(!readdirSync(join(root, 'good')).includes('open.txt'))
  const bad = run('bad', 'although')
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /kept\.txt:1: private word 1/)
  assert.ok(!readdirSync(join(root, 'bad')).includes('.git'))
  assert.match(run('good', 'hidden name').stderr, /not empty/)
})
