// Asks ten typical questions through the running app with invented books. Not part of the app.
// Build first, then: DEEPSEEK_API_KEY=... node apps/api/scripts/try-chat.mjs
// DEEPSEEK_BASE_URL and DEEPSEEK_CHAT_MODEL are optional. It ends with an error when an answer contains the notation of a call. The key goes only to that endpoint, and the books are deleted at the end.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, scryptSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const questions = [
  '我的钱现在都放在哪', '上个月花最多的是什么', '和上个月比，哪里花多了', '证券亏了多少', '最近三个月平均每个月花多少',
  '上个月在海底捞花了多少', '我每个月有哪些固定扣款', '我的备用金够用几个月', '我的钱怎么分配会更好', '明年房价会涨吗',
]
if (!process.env.DEEPSEEK_API_KEY) throw new Error('Set DEEPSEEK_API_KEY')

const api = resolve(import.meta.dirname, '..')
const data = mkdtempSync(join(tmpdir(), 'ledger-try-chat-'))
const env = { ...process.env, DATABASE_URL: `file:${data}/ledger.db`, LEDGER_DATA_DIR: data }
const password = randomBytes(16).toString('hex')
const salt = randomBytes(16)
const port = await new Promise(done => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})
const origin = `http://127.0.0.1:${port}`
let cookie = ''
let app

async function call(path, body, method = 'POST') {
  const form = body instanceof FormData
  const response = await fetch(origin + '/api' + path, { method, headers: { origin, cookie, ...(!form && { 'content-type': 'application/json' }) }, body: form ? body : JSON.stringify(body) })
  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  return response
}
const day = (monthsBack, date) => {
  const [year, month] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 - monthsBack, date)).toISOString().slice(0, 10)
}

async function books() {
  const rows = []
  const add = (date, label, detail, amount, income = false, kind = '商户消费') => rows.push([date + ' 12:00:00', kind, label, detail, income ? '收入' : '支出', amount, income ? '/' : '零钱',
    income ? '已存入零钱' : '支付成功', 'try-' + rows.length, '', ''])
  for (let back = 4; back >= 1; back--) {
    add(day(back, 1), '示例科技有限公司', '工资', '18000.00', true)
    add(day(back, 2), '示例公寓管理有限公司', '房租', '4200.00')
    add(day(back, 5), '海底捞火锅', '堂食', (310.5 + back * 20).toFixed(2))
    add(day(back, 8), '城市地铁', '乘车', '46.00')
    add(day(back, 12), '永辉超市', '日用品', (420.3 + (back === 1 ? 380 : 0)).toFixed(2))
    add(day(back, 15), '李小红', '转账给李小红', '300.00', false, '转账')
    add(day(back, 20), '示例视频会员', '自动续费', '25.00')
    add(day(back, 26), '瑞幸咖啡', '拿铁', '19.90')
  }
  add(day(1, 18), '示例数码专营店', '耳机', '1299.00')
  // Once in all months, so it is no part of the usual spending.
  add(day(3, 16), '示例家电商城', '洗衣机', '9800.00')
  const file = [['微信支付账单明细'], [`导出时间：[${day(0, 1)} 12:00:00]`], [`共${rows.length}笔记录`],
    ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'], ...rows].map(row => row.join(',')).join('\r\n')
  const form = new FormData()
  form.set('file', new Blob([file]), 'wechat.csv')
  await call('/imports/upload', form)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  for (const [name, balanceCents] of [['示例银行', 8_234_567], ['备用银行', 1_500_000]]) {
    const account = await (await call('/accounts', { name, group: 'bank', mode: 'manual' })).json()
    await call(`/accounts/${account.id}/snapshots`, { date: day(4, 1), balanceCents: balanceCents - 900_000 })
    await call(`/accounts/${account.id}/snapshots`, { date: today, balanceCents })
  }
  const broker = await (await call('/accounts', { name: '示例证券', group: 'invest', mode: 'manual' })).json()
  const holdings = [['000300', '示例沪深300指数', 'broad_index', '20000', 2_400_000, 1.08], ['600000', '示例股份', 'stock', '1000', 1_250_000, 10.4]]
  for (const [code, name, type, openingShares, openingCostCents] of holdings) await call('/holdings', { accountId: broker.id, code, name, type, openingDate: day(4, 1), openingShares, openingCostCents })
  await call('/recurring', { name: '示例视频会员', amountCents: 2_500, currency: 'CNY', cycle: 'monthly', nextDate: day(-1, 1) })
  // Never in the statements.
  await call('/recurring', { name: '示例域名', amountCents: 8_800, currency: 'CNY', cycle: 'yearly', nextDate: day(-6, 1) })
  const Database = createRequire(join(api, 'package.json'))('better-sqlite3')
  const db = new Database(join(data, 'ledger.db'))
  for (const [code, , , , , price] of holdings) db.prepare('INSERT INTO daily_prices (securityId, date, price) SELECT id, ?, ? FROM securities WHERE code = ?').run(today, Math.round(price * 10_000), code)
  db.close()
}

const { hasMarkup } = createRequire(import.meta.url)(join(api, 'dist/modules/chat/deepseek.js'))
try {
  execFileSync(process.execPath, ['dist/migrate.js'], { cwd: api, env, stdio: 'ignore' })
  app = spawn(process.execPath, ['dist/main.js'], { cwd: api, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...env, PORT: String(port), LEDGER_ORIGIN: origin, LEDGER_SECURE_COOKIE: 'false', LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}` } })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 200 || app.exitCode !== null) throw new Error('The app did not start')
    await new Promise(done => setTimeout(done, 100))
  }
  cookie = (await call('/login', { password })).headers.get('set-cookie').split(';')[0]
  await books()
  await call('/settings', { chatEnabled: true }, 'PATCH')
  for (const [index, question] of questions.entries()) {
    const from = performance.now()
    const events = (await (await call('/chat', { messages: [{ role: 'user', content: question }] })).text()).trim().split('\n').map(line => JSON.parse(line))
    const seconds = ((performance.now() - from) / 1000).toFixed(1)
    const text = events.slice(events.map(event => event.type).lastIndexOf('restart') + 1).filter(event => event.type === 'text').map(event => event.text).join('')
    const { type, code, unverified = [], cut } = events.at(-1)
    console.log(`\n${index + 1}. ${question}\nFunctions: ${events.filter(event => event.type === 'call').map(event => event.name + (event.href || event.name === 'calculate' ? '' : ' (failed)')).join(', ') || 'none'}\nSeconds: ${seconds}`)
    if (type === 'error') console.log(`Error: ${code}`)
    if (unverified.length) console.log(`Figures without a source: ${unverified.join(', ')}`)
    if (cut) console.log('The answer was cut')
    console.log(text)
    if (hasMarkup(text)) {
      console.log('MARKUP in this answer')
      process.exitCode = 1
    }
  }
} finally {
  app?.kill()
  if (app && app.exitCode === null) await new Promise(done => app.once('exit', done))
  rmSync(data, { recursive: true, force: true })
}
