/**
 * Tries an update of the Docker image and the way back, with invented statements in a volume of its own, which is removed afterwards.
 *
 *   pnpm build && node scripts/rehearse-update.mjs OLD_IMAGE NEW_IMAGE [DIR]
 *
 * It fills a ledger with the old version, updates it as docs/docker.md says and compares every figure. Then it adds what only the new
 * version reads, and goes back twice: with the same data, and with the backup from before the update. If the update changes the database,
 * the old version has to refuse the same data and leave it as it is. What is different is listed in
 * DIR/report.md, with pictures of the pages. It needs Docker and Chrome. rehearsal.yml runs it on GitHub.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { openChrome } from './chrome.mjs'

const root = resolve(import.meta.dirname, '..')
const password = 'synthetic-rehearsal'
const months = ['2026-01', '2026-02']

/** The invented files of the tests: what the old version reads, the same accounts later, and the banks that only the new one reads. */
async function samples() {
  const api = join(root, 'apps/api')
  const vite = createRequire(join(root, 'apps/web/package.json')).resolve('vite')
  const { build } = createRequire(vite)('esbuild')
  const file = join(api, 'dist/rehearsal-samples.mjs')
  const banks = ['icbc-debit-csv-2', 'icbc-credit-csv', 'ccb-debit-xls', 'citic-credit-xls', 'boc-debit-pdf', 'bocom-credit-mail', 'abc-debit-pdf', 'bmo-debit-csv', 'cib-debit-xlsx', 'jd-shop-csv']
  await build({
    bundle: true, packages: 'external', platform: 'node', format: 'esm', outfile: file, logLevel: 'error',
    stdin: { resolveDir: join(api, 'src/ingest'), contents: `
      import { cases } from './identity.test-helper'
      import * as meituan from './providers/meituan-shop-csv/sample.test-helper'
      import { csvBytes, yuan } from './providers/sample.test-helper'
      ${banks.map((bank, i) => `import bank${i} from './providers/${bank}/sample.test-helper'`).join('\n')}
      const { first, second } = (await cases()).everything
      export { first, second }
      export const banks = await Promise.all([${banks.map((_, i) => `bank${i}`)}].map(async bank => [bank.file, await bank.write(bank.cells())]))
      // The card bill of first and second again, in the other format.
      export const card = ['card.csv', csvBytes([['招商银行信用卡对账单（个人消费卡账户 2026年01月）'], ['交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地金额'],
        ...[['01/03', '01/04', '示例书店', 500], ['01/05', '01/06', '支付宝-示例奶茶', 2100], ['01/08', '01/09', '示例加油站', 20000], ['01/08', '01/09', '示例加油站', 20000], ['01/10', '01/10', '示例停车', 1000],
          ['', '01/12', '掌上生活还款', -50000], ['', '01/13', '示例商户退款', -3000], ['01/18', '01/20', '示例书店', 5500]].map(([paid, posted, name, cents]) => [paid, posted, name, yuan(cents), name === '示例停车' ? '1234' : '8848', yuan(cents)])])]
      // What was bought with a payment that the daily mail has.
      export const shop = ['meituan.csv', csvBytes(meituan.file([{ day: '2026-01-08', time: '19:59:50', title: '示例外卖订单', cents: 700, paid: '招商银行信用卡(8848)', order: '400000000001' }]))]
      // A file without a card number. Nobody answers the question.
      export const asked = ['records.csv', csvBytes([['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要'], ['2026-02-02', 'CNY', '-10.00', '990.00', '快捷支付', '示例面馆', ''], ['2026-02-03', 'CNY', '-5.00', '985.00', '快捷支付', '示例面馆', '']])]
    ` },
  })
  return import(pathToFileURL(file).href)
}

export class Ledger {
  constructor(origin) { this.origin = origin }
  async send(path, method = 'GET', body) {
    const form = body instanceof FormData
    return fetch(this.origin + '/api' + path, { method, body: form || body === undefined ? body : JSON.stringify(body),
      headers: { origin: this.origin, ...(this.cookie && { cookie: this.cookie }), ...(body !== undefined && !form && { 'content-type': 'application/json' }) } })
  }
  async api(path, method, body) {
    const response = await this.send(path, method, body)
    const text = await response.text()
    if (!response.ok) throw new Error(`${method ?? 'GET'} ${path}: ${response.status} ${text}`)
    return text ? JSON.parse(text) : undefined
  }
  /** Sets the password of a new ledger, or logs in. */
  async enter() {
    const { needed } = await this.api('/setup')
    const response = await this.send(needed ? '/setup' : '/login', 'POST', { password, ...(needed && { province: null }) })
    if (!response.ok) throw new Error(`No login: ${response.status} ${await response.text()}`)
    this.cookie = response.headers.get('set-cookie').split(';')[0]
  }
  upload([name, bytes]) {
    const body = new FormData()
    body.set('file', new Blob([bytes]), name)
    return this.api('/imports/upload', 'POST', body)
  }
  async payments() {
    const all = []
    for (let page = 1; ; page++) {
      const { entries, total } = await this.api(`/transactions?pageSize=100&page=${page}`)
      all.push(...entries)
      if (!entries.length || all.length >= total) return all
    }
  }
  /** What the pages show, by path. */
  async pages() {
    const paths = ['/imports', '/imports/daily', '/categories', '/inbox', '/recurring', '/utilities', '/advice', '/hidden-transactions?pageSize=100', '/settings', '/settings/family', '/settings/mailbox', '/settings/mcp', '/rules',
      ...months.flatMap(month => [...['month', 'quarter', 'year'].map(period => `/overview?period=${period}&month=${month}`), `/accounts?month=${month}`, `/investments?month=${month}`, `/categories/summary?month=${month}&kind=expense`, `/categories/summary?month=${month}&kind=income`])]
    const shown = { '/transactions': await this.payments() }
    for (const path of paths) shown[path] = await this.api(path)
    const { groups } = shown[`/accounts?month=${months[0]}`]
    for (const { id } of groups.flatMap(group => group.accounts)) shown[`/accounts/${id}`] = await this.api(`/accounts/${encodeURIComponent(id)}?month=${months[0]}`)
    return shown
  }
}

/** Every value of the first that is not the same in the second. What the second has in addition is no difference. */
export function differences(before, after, path = '') {
  if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) return Object.is(before, after) ? [] : [[path, before, after]]
  if (Array.isArray(before) && Array.isArray(after) && before.length !== after.length) return [[`${path}.length`, before.length, after.length]]
  return Object.keys(before).flatMap(key => differences(before[key], after[key], `${path}${Array.isArray(before) ? `[${key}]` : `${path && ' '}${key}`}`))
}

/**
 * ledger: starts a version on the same data, stops it, makes and restores a backup, and names the last migration of a version.
 * ownBackup: the one that the app made by itself at the update, if it does that.
 */
export async function rehearse(ledger, output) {
  mkdirSync(output, { recursive: true })
  const { first, second, banks, card, shop, asked } = await samples()
  const lines = []
  const problems = []
  const say = line => { lines.push(line); console.log(line) }
  /** One line for each kind of value, with an example. */
  const list = found => {
    const kinds = Map.groupBy(found, ([path]) => path.replace(/\[\d+\]/g, '[]').replace(/month=\S+/, 'month=…'))
    for (const [kind, [[, before, after], ...more]] of kinds) say(`- \`${kind}\`${more.length ? ` ${more.length + 1} times` : ''}: ${JSON.stringify(before)?.slice(0, 120)} → ${JSON.stringify(after)?.slice(0, 120)}`)
  }
  const same = (what, before, after) => {
    const found = differences(before, after)
    say(`${what}: ${found.length ? `${found.length} differences` : 'the same'}`)
    list(found)
    if (found.length) problems.push(what)
  }
  const upload = async (it, files) => {
    for (const file of files) {
      const { status, error, coverage } = await it.upload(file)
      say(`- ${file[0]}: ${status}${error ? `, ${error}` : ''}, ${coverage.map(item => `${item.name ?? item.source} ${item.parsed}${item.overlap ? ` (${JSON.stringify(item.overlap)})` : ''}`).join(', ')}`)
    }
  }
  const migrations = ['old', 'new'].map(version => ledger.migration(version))
  const changed = migrations[0] !== migrations[1]
  /** An old version must not open a database that a newer one changed. */
  const refused = async () => {
    const started = await ledger.start('old').then(() => true, error => void say(`The old version does not start: ${error.message.split('\n')[0]}`))
    if (started) problems.push('The old version opened the changed database')
  }
  const browser = process.env.REHEARSAL_PICTURES === 'false' ? undefined : await openChrome()
  const pictures = async (it, stage) => {
    if (!browser) return
    const [name, value] = it.cookie.split(/=(.*)/s)
    await browser.tab('Network.setCookie', { name, value, url: it.origin })
    for (const [width, height] of [[1440, 1500], [390, 1500]]) {
      await browser.size(width, height, 1)
      for (const [page, path] of [['overview', '/?month=2026-01'], ['import', '/import'], ['transactions', '/transactions'], ['settings', '/settings']]) {
        await browser.open(it.origin + path)
        if (page === 'settings') await browser.evaluate(`document.getElementById('books')?.scrollIntoView({ block: 'center' })`)
        const { data } = await browser.tab('Page.captureScreenshot', { format: 'png' })
        writeFileSync(join(output, `${stage}-${page}-${width}.png`), Buffer.from(data, 'base64'))
      }
    }
  }
  try {
    say('## The old version')
    let it = await ledger.start('old')
    await upload(it, first)
    const [one, two, three] = (await it.payments()).filter(row => row.kind === 'expense')
    await it.api(`/transactions/${one.id}`, 'PATCH', { note: '示例备注', categoryId: 'transport-4' })
    await it.api(`/hidden-transactions/${two.id}`, 'POST', { action: 'hide', merchant: false })
    await it.api(`/transactions/${three.id}`, 'PATCH', { categoryId: 'transport-4' })
    await it.api('/accounts/wechat-balance/snapshots', 'POST', { date: '2026-01-15', balanceCents: 900_000 })
    await it.api('/settings/family', 'PUT', { password: 'synthetic-family' })
    const before = await it.pages()
    say(`${before['/transactions'].length} payments, ${before['/inbox'].length} questions`)
    await pictures(it, '1-old')
    const backup = await ledger.backup()

    say('\n## Updated')
    it = await ledger.start('new')
    const own = await ledger.ownBackup?.()
    if (own) say('The app made a backup by itself before the update')
    else if (changed && ledger.ownBackup) problems.push('No backup before the update')
    same('Every page after the update', before, await it.pages())
    await pictures(it, '2-updated')

    say('\n## New statements in the new version')
    await upload(it, [...second, ...banks, card, shop, asked])
    const batch = (await it.api('/imports')).find(item => item.filename === card[0])
    const replacement = `/imports/${batch.id}/replacement/${batch.coverage[0].hash}`
    const { plan, ...effect } = await it.api(replacement)
    say(`- card.csv instead of the mail: ${JSON.stringify(effect)}`)
    await it.api(replacement, 'POST', { plan })
    const { payments } = await it.api('/loans/new')
    await it.api('/loans', 'POST', { name: '示例房贷', principalCents: 30_000_000, date: '2026-01-01', rate: 3.6, payments: payments.slice(0, 1).map(({ payee, cents }) => ({ payee, cents })) })
    const now = Date.now()
    let check
    for (let i = 0; i < 100 && !(check && Date.parse(check.checkedAt) >= now - 5_000); i++) {
      await delay(300)
      check = (await it.api('/settings/books')).last
    }
    say(`Double entry: ${check?.figures} figures, ${JSON.stringify(check?.differences)}`)
    if (!check || check.failed || check.differences.length) problems.push('Double entry')
    const after = await it.pages()
    say(`${after['/transactions'].length} payments, ${after['/inbox'].length} questions`)
    await pictures(it, '3-new-statements')

    if (changed) {
      say('\n## The old version with the same data')
      say(`The update changed the database: ${migrations.join(' → ')}`)
      await refused()
      say('\n## Forward again')
      it = await ledger.start('new')
      same('Every page after the old version was tried', after, await it.pages())
      await refused()
    } else {
      say('\n## Back to the old version with the same data')
      it = await ledger.start('old')
      const back = await it.pages()
      const lost = differences(after, back)
      const count = new Map()
      for (const [path] of lost) count.set(path.split(/[ [.]/)[0], (count.get(path.split(/[ [.]/)[0]) ?? 0) + 1)
      say(`${lost.length} values are not shown as before: ${[...count].map(([path, count]) => `${path} ${count}`).join(', ') || 'none'}`)
      list(lost)
      // The old version can ask about the same payments in another question.
      const payments = ({ type, transactions }) => transactions.map(({ id }) => `${type} ${id}`)
      const kept = new Set(back['/inbox'].flatMap(item => [item.id, ...payments(item)]))
      for (const item of after['/inbox']) {
        const about = payments(item)
        if (!kept.has(item.id)) say(`- question ${about.length && about.every(id => kept.has(id)) ? 'asked in other words' : 'not shown'}: ${item.title}`)
      }
      // The name of the bank, what a shop says about a payment and the number of questions are no figures.
      const figures = lost.filter(([path]) => /^\/(transactions|overview|accounts|categories|investments)/.test(path) && !/ (channel|order|method|inboxCount)$/.test(path))
      if (figures.length) problems.push(`${figures.length} figures after going back`)
      await pictures(it, '4-back-same-data')
      say('The old version can go on working:')
      await upload(it, [['later.eml', Buffer.concat([second.find(([name]) => name.endsWith('.eml') && !name.includes('daily'))[1], Buffer.from('\r\n')])], asked])
      say(`${(await it.payments()).length} payments afterwards, ${after['/transactions'].length} before. The mail of days that were booked from card.csv is booked once more.`)

      say('\n## Forward again')
      it = await ledger.start('new')
      say(`${(await it.payments()).length} payments`)
    }

    say('\n## Back to the old version with the backup from before the update')
    await ledger.restore(own ?? backup)
    it = await ledger.start('old')
    same('Every page with the backup', before, await it.pages())
    await pictures(it, '5-back-backup')
  } finally {
    if (problems.length) say(`\n**Look at:** ${problems.join('; ')}`)
    writeFileSync(join(output, 'report.md'), lines.join('\n') + '\n')
    await browser?.close()
  }
  return problems
}

/** The two containers of compose.yaml, with a volume that is removed at the end. */
function containers(images, port = '3199') {
  const project = `ledger-rehearsal-${process.pid}`
  let image = images.old
  const compose = (args, output = 'inherit') => execFileSync('docker', ['compose', '-p', project, '-f', join(root, 'compose.yaml'), ...args],
    { env: { ...process.env, LEDGER_IMAGE: image, LEDGER_PORT: port, LEDGER_PETROL_PROVINCE: 'none' }, stdio: ['ignore', output, 'inherit'], encoding: 'utf8' })
  return {
    async start(version) {
      compose(['stop', 'worker'])
      image = images[version]
      compose(['up', '-d', '--pull', 'never', '--wait'])
      const it = new Ledger(`http://localhost:${port}`)
      await it.enter()
      return it
    },
    migration: version => execFileSync('docker', ['run', '--rm', '--entrypoint', 'ls', images[version], 'prisma/migrations'], { encoding: 'utf8' }).split('\n').filter(name => /^\d/.test(name)).sort().at(-1),
    backup: () => compose(['exec', '-T', 'worker', 'ledger-maintenance', 'backup'], 'pipe').trim(),
    restore(file) {
      compose(['stop'])
      compose(['run', '--rm', '--no-deps', '--entrypoint', 'ledger-maintenance', 'worker', 'restore', file])
    },
    logs: () => compose(['logs', '--no-color'], 'pipe'),
    remove: () => compose(['down', '-v']),
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [old, now, output = 'rehearsal'] = process.argv.slice(2)
  if (!old || !now) throw new Error('Usage: rehearse-update.mjs OLD_IMAGE NEW_IMAGE [DIR]')
  const ledger = containers({ old, new: now })
  try {
    const problems = await rehearse(ledger, resolve(output))
    writeFileSync(join(resolve(output), 'containers.log'), ledger.logs())
    if (problems.length) process.exitCode = 1
  } finally {
    ledger.remove()
    rmSync(join(root, 'apps/api/dist/rehearsal-samples.mjs'), { force: true })
  }
}
