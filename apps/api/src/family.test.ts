import type { AccountsOverview, CategoryDetail, CategoryNode, HoldingView, Investments, LoanPreview, LoanView, Overview, TransactionsPage, Utilities, VisibleInvestments } from '@ledger/shared'
import Database from 'better-sqlite3'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './database'
import { forFamily, FamilyView } from './family'
import { backup } from './jobs/backup'
import { restore } from './jobs/backup-cli'
import { csv, row } from './ingest/fixtures.test-helper'
import { shiftDay } from './modules/investments/dates'
import { household, lastMonth, priceDates, thisMonth, today } from './modules/mcp/mcp.test-helper'
import { migrate } from './migrate'
import { freePort } from './port.test-helper'
import { expectMode } from './mode.test-helper'

jest.setTimeout(60_000)

const owner = 'synthetic-owner-password'
const family = 'family-pass'
let root: string
let data: string
let logs = ''
let child: ChildProcess
let origin: string

/** Runs before the app and writes down every route that is registered, whoever registers it. */
const recorder = `
const express = require('express')
const { appendFileSync } = require('node:fs')
for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all', 'options', 'head']) {
  const original = express.application[method]
  express.application[method] = function (path, ...handlers) {
    if (handlers.length && typeof path === 'string') appendFileSync(process.env.ROUTES_FILE, method.toUpperCase() + ' ' + path + '\\n')
    return original.call(this, path, ...handlers)
  }
}`

async function start() {
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const salt = Buffer.alloc(16, 1)
  child = spawn(process.execPath, ['--require', join(root, 'recorder.cjs'), 'dist/main.js'], { env: { ...process.env, NODE_PATH: join(process.cwd(), 'node_modules'), ROUTES_FILE: join(root, 'routes.txt'), DEEPSEEK_API_KEY: '',
    DATABASE_URL: `file:${data}/ledger.db`, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin, LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(owner, salt, 64).toString('hex')}` } })
  child.stderr!.on('data', bytes => { logs += bytes })
  child.stdout!.on('data', bytes => { logs += bytes })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 600 || child.exitCode !== null) throw new Error('Test API did not start: ' + logs)
    await new Promise(done => setTimeout(done, 30))
  }
}
async function stop() {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill()
  await once(child, 'exit')
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-family-'))
  await writeFile(join(root, 'recorder.cjs'), recorder)
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${root}/seed.db` } })
})
beforeEach(async () => {
  logs = ''
  data = await mkdtemp(join(root, 'case-'))
  await copyFile(join(root, 'seed.db'), join(data, 'ledger.db'))
  await start()
})
afterEach(async () => {
  await stop()
  expect(logs).toBe('')
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

const send = (path: string, { cookie = '', method = 'GET', body, headers }: { cookie?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
  const form = body instanceof FormData
  return fetch(origin + path, { method, body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    headers: { cookie, origin, ...(body !== undefined && !form && { 'content-type': 'application/json' }), ...headers } })
}
const tryLogin = (password: string) => send('/api/login', { method: 'POST', body: { password } })
async function login(password: string) {
  const response = await tryLogin(password)
  expect([response.status, await response.json()]).toEqual([201, { ok: true }])
  return response.headers.get('set-cookie')!.split(';')[0]
}
const setFamily = (cookie: string, password: unknown) => send('/api/settings/family', { cookie, method: 'PUT', body: { password } })
const status = async (cookie: string, path = '/api/session') => (await send(path, { cookie })).status
const role = async (cookie: string) => (await (await send('/api/session', { cookie })).json()).role
async function both() {
  const cookie = await login(owner)
  expect((await setFamily(cookie, family)).status).toBe(200)
  return { cookie, relative: await login(family) }
}
async function api<T>(cookie: string, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const response = await send('/api' + path, { cookie, method, body })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`)
  return response.json() as Promise<T>
}
const unknown = (method: string, path: string) => JSON.stringify({ message: `Cannot ${method} ${path}`, error: 'Not Found', statusCode: 404 })

it('answers the listed routes and hides every other registered one', async () => {
  const { cookie, relative } = await both()
  await household((path, body, method) => api(cookie, path, body, method))
  const { groups } = await api<AccountsOverview>(cookie, '/accounts')
  const { funds } = await api<Investments>(cookie, '/investments')
  const ids: Record<string, string> = { accounts: groups[0].accounts[0].id, categories: 'food', holdings: funds[0].id }
  const routes = [...new Set((await readFile(join(root, 'routes.txt'), 'utf8')).trim().split('\n'))].filter(route => route.includes(' /api/'))
  expect(routes.length).toBeGreaterThan(50)
  expect(routes).toEqual(expect.arrayContaining(['GET /api/inbox', 'PUT /api/settings/deepseek-key', 'PUT /api/settings/family', 'POST /api/chat', 'GET /api/transactions/:id/merge-candidates']))

  // The body of an unknown route, as the app itself writes it for the owner.
  const missing = await send('/api/nothing', { cookie })
  expect([missing.status, await missing.text()]).toEqual([404, unknown('GET', '/api/nothing')])
  const open: string[] = []
  for (const route of routes) {
    const [method, pattern] = route.split(' ')
    const path = pattern.replace(':id', encodeURIComponent(ids[pattern.split('/')[2]] ?? 'x'))
    if (['/api/login', '/api/logout', '/api/health', '/api/setup'].includes(path)) continue
    const response = await send(path, { cookie: relative, method, body: method === 'GET' ? undefined : {} })
    const text = await response.text()
    if (response.status === 200) open.push(route)
    else expect([route, response.status, text]).toEqual([route, 404, unknown(method, path)])
    if (method !== 'GET') continue
    const head = await send(path, { cookie: relative, method: 'HEAD' })
    expect([route, head.status]).toEqual([route, response.status])
    expect([route, (await send(path, { cookie: relative, method: 'OPTIONS' })).status]).toEqual([route, 404])
  }
  expect(open.sort()).toEqual(['/accounts', '/accounts/:id', '/categories', '/categories/:id', '/categories/summary', '/holdings/:id/trades', '/investments', '/overview', '/session', '/transactions', '/utilities'].map(path => 'GET /api' + path))

  // Other spellings, broken bodies and large bodies tell nothing about a closed route.
  for (const path of ['/api/inbox/', '/api/INBOX', '/API/inbox', '/api/%69nbox', '/api/overview/', '/api/Overview', '/api/overview%2F', '/api/%6fverview', '/api/accounts/x/../../inbox/x', '/api/accounts/x%2Fsnapshots/y', '/api//inbox', '/api/inbox?x=/api/overview', '/api/', '/api', '/api/categories/a/b']) {
    const [code, text] = await new Promise<[number, string]>((done, fail) => {
      // fetch would tidy up the path.
      httpRequest({ host: '127.0.0.1', port: new URL(origin).port, path, headers: { cookie: relative } }, response => {
        let text = ''
        response.on('data', part => { text += part }).on('end', () => done([response.statusCode!, text]))
      }).on('error', fail).end()
    })
    expect([path, code, text]).toEqual([path, 404, unknown('GET', path)])
  }
  for (const path of ['/api/settings/deepseek-key', '/api/chat', '/api/imports/upload', '/api/nothing']) for (const body of ['{"broken', 'x'.repeat(10_000)]) {
    const response = await fetch(origin + path, { method: 'POST', body, headers: { cookie: relative, origin, 'content-type': 'application/json' } })
    expect([response.status, await response.text()]).toEqual([404, unknown('POST', path)])
  }
  expect((await send('/mcp', { cookie: relative, method: 'POST', body: {} })).status).toBe(401)
  expect((await send('/api/logout', { cookie: relative, method: 'POST', headers: { origin: 'http://evil.example' } })).status).toBe(403)
})

it('gives the family the same figures without the open work of the owner', async () => {
  const { cookie, relative } = await both()
  await household((path, body, method) => api(cookie, path, body, method))
  const { id: loan } = await api<{ id: string }>(cookie, '/loans', { name: '合成房贷', principalCents: 80_000_000, date: shiftDay(`${thisMonth}-01`, -40), rate: 3.6, payments: [] })
  const { groups } = await api<AccountsOverview>(cookie, '/accounts')
  const { funds } = await api<Investments>(cookie, '/investments')
  const texts: string[] = []
  for (const path of [`/overview?month=${thisMonth}`, `/overview?month=${lastMonth}&period=year`, '/transactions', '/categories', `/categories/summary?month=${lastMonth}`, `/categories/food?month=${lastMonth}`, '/accounts',
    ...groups.flatMap(group => group.accounts).map(account => `/accounts/${encodeURIComponent(account.id)}?month=${lastMonth}`), '/investments', `/holdings/${funds[0].id}/trades`]) {
    const [full, seen] = await Promise.all([api(cookie, path), api(relative, path)])
    expect(seen).toEqual(forFamily(full))
    texts.push(JSON.stringify(seen))
  }
  expect(texts.join()).not.toMatch(/inboxCount|lastImportAt|toVerify|"rules"|"reasons":\["|reminder/)
  // The debt is there like every other balance, and no page of it.
  const accounts = await api<AccountsOverview>(relative, '/accounts')
  expect(accounts.loan).toMatchObject({ cents: 80_000_000, home: false })
  expect(accounts.groups.find(({ group }) => group === 'loan')).toMatchObject({ total: { cents: -80_000_000 }, accounts: [{ id: loan, loan: { cents: 80_000_000 } }] })
  const [{ id: typed }] = (await api<LoanView>(cookie, `/loans/${loan}`)).principals
  const principal = `/loans/${loan}/principals/${typed}`
  for (const [method, path] of [['PUT', principal], ['DELETE', principal], ['POST', principal + '/preview'], ['GET', principal + '/removal'], ['GET', `/loans/${loan}`], ['DELETE', `/loans/${loan}`], ['GET', '/loans/new'], ['POST', '/loans'], ['POST', `/loans/${loan}/payments`], ['POST', `/accounts/${loan}/snapshots`], ['PATCH', `/accounts/${loan}`]]) {
    expect([path, (await send('/api' + path, { cookie: relative, method, body: method === 'GET' ? undefined : { date: today, balanceCents: -5 } })).status]).toEqual([path, 404])
  }
  expect((await api<AccountsOverview>(cookie, '/accounts')).loan).toMatchObject({ cents: 80_000_000 })
  // The owner can: the routes are there, and the only figure stays.
  const before = (await api<LoanView>(cookie, `/loans/${loan}`)).principals[0]
  expect(await api<LoanPreview>(cookie, principal + '/preview', { date: before.date, cents: 79_000_000 })).toMatchObject({ changes: expect.arrayContaining([{ month: null, name: '贷款', before: -80_000_000, after: -79_000_000 }]) })
  expect((await send('/api' + principal, { cookie, method: 'DELETE' })).status).toBe(409)
  expect((await api<LoanView>(cookie, principal, { date: before.date, cents: 79_000_000 }, 'PUT')).cents).toBe(79_000_000)
  const [full, seen] = await Promise.all([api<Overview>(cookie, '/overview'), api<Overview>(relative, '/overview')])
  expect(full.inboxCount).toBeGreaterThan(0)
  expect(full.lastImportAt).toBeTruthy()
  expect(full.netWorth.total.reasons).not.toEqual([])
  expect(seen.netWorth.total).toEqual({ ...full.netWorth.total, reasons: [] })
  expect(seen.expense.value.cents).toBe(full.expense.value.cents)
  expect(full).toHaveProperty('accountGroups.0.missingBalances')
  await api(cookie, '/rules', { field: 'counterparty', op: 'equals', value: '合成', categoryId: 'food' })
  expect((await api<CategoryDetail>(cookie, '/categories/food')).rules).toHaveLength(1)
  const rows = await api<TransactionsPage>(relative, '/transactions')
  expect(rows.total).toBe((await api<TransactionsPage>(cookie, '/transactions')).total)
  for (const row of rows.entries) expect(row).toMatchObject({ reason: null, mergedCopies: [], categorySource: null, categoryGuessed: false })
})

it('leaves the cost and the returns since the purchase out of every answer for the family', async () => {
  const { cookie, relative } = await both()
  await household((path, body, method) => api(cookie, path, body, method))
  const fund = (await api<Investments>(cookie, '/investments')).funds[0]
  await api(cookie, `/holdings/${fund.id}/trades`, { type: 'sell', date: `${lastMonth}-10`, shares: '110', amountCents: 13_200, feeCents: 0 })
  const sold = await api<HoldingView>(cookie, '/holdings', { accountId: fund.accountId, code: '600001', name: '示例股份', type: 'stock', openingDate: `${lastMonth}-01`, openingShares: '100', openingCostCents: 50_000 })
  await api(cookie, `/holdings/${sold.id}/trades`, { type: 'sell', date: `${lastMonth}-10`, shares: '100', amountCents: 62_000, feeCents: 0 })
  const db = await connect(`file:${data}/ledger.db`)
  try {
    const securities = await db.security.findMany()
    await db.dailyPrice.createMany({ data: securities.flatMap(({ id }) => priceDates.map((date, i) => ({ securityId: id, date, price: BigInt(10_000 + i * 1_000) }))) })
  } finally { await db.$disconnect() }

  // ¥100 for 60 days each, the last one 50 days ago, so the phone is a to-do in what comes next.
  const body = new FormData()
  body.set('file', new Blob([Uint8Array.from(csv([170, 110, 50].map(days => row({ id: `phone-${days}`, date: `${shiftDay(today, -days)} 10:00:00`, label: '中国移动', detail: '话费充值', amount: '100.00' }))))]), 'phone.csv')
  await api(cookie, '/imports/upload', body)

  // The owner's answer in full, so the figures below are really there to be left out.
  const full = await api<Investments>(cookie, '/investments')
  const exact = (cents: number) => ({ cents, partial: false, reasons: [] })
  expect(full.totalReturn).toEqual({ value: exact(32_985), rate: expect.any(Number), investedCents: expect.any(Number), holding: exact(18_886), realized: exact(14_099) })
  expect(full.funds[0]).toMatchObject({ cost: exact(99_914), holdingReturn: exact(18_886), holdingReturnRate: 18_886 / 99_914, realizedReturn: exact(2_099) })
  expect(full.stocks[0]).toMatchObject({ shares: '0', realizedReturn: exact(12_000) })

  const ids: Record<string, string[]> = {
    accounts: (await api<AccountsOverview>(cookie, '/accounts')).groups.flatMap(group => group.accounts.map(account => account.id)),
    categories: (await api<CategoryNode[]>(cookie, '/categories')).map(category => category.id), holdings: [fund.id, sold.id],
  }
  const keys = (value: unknown): string[] => typeof value !== 'object' || value === null ? []
    : Object.entries(value).flatMap(([key, item]) => [...Array.isArray(value) ? [] : [key], ...keys(item)])
  const routes = new Set((await readFile(join(root, 'routes.txt'), 'utf8')).split('\n').filter(route => route.startsWith('GET /api/') && !['GET /api/health', 'GET /api/setup'].includes(route)))
  const open = new Set<string>()
  for (const route of routes) {
    const pattern = route.slice(4)
    for (const id of pattern.includes(':id') ? ids[pattern.split('/')[2]] ?? ['x'] : ['']) for (const query of ['', `?month=${lastMonth}`, '?period=year']) {
      const response = await send(pattern.replace(':id', encodeURIComponent(id)) + query, { cookie: relative })
      if (response.status !== 200) continue
      open.add(pattern)
      expect([pattern, keys(await response.json()).filter(key => /cost|invested|realized|holdingReturn|totalReturn/i.test(key))]).toEqual([pattern, []])
    }
  }
  expect(open.size).toBe(11)

  const seen = await api<VisibleInvestments>(relative, '/investments')
  const expected: Partial<Investments> = structuredClone(full)
  delete expected.totalReturn
  for (const holding of [...expected.funds!, ...expected.stocks!] as Partial<HoldingView>[]) for (const key of ['cost', 'holdingReturn', 'holdingReturnRate', 'realizedReturn'] as const) delete holding[key]
  expect(seen).toEqual(expected)

  const [bills, seenBills] = await Promise.all([api<Utilities>(cookie, '/utilities'), api<Utilities>(relative, '/utilities')])
  expect(bills.utilities.find(item => item.kind === 'phone')).toMatchObject({ last: { cents: 10_000 }, topUp: { cents: 10_000 } })
  expect(seenBills).toEqual(bills)
  const [next, seenNext] = (await Promise.all([api<Overview>(cookie, '/overview'), api<Overview>(relative, '/overview')])).map(({ upcoming }) => upcoming.filter(item => item.kind === 'expected'))
  expect(next).toMatchObject([{ id: 'top_up:phone', title: '话费该充值了', cnyCents: -10_000 }])
  expect(seenNext).toEqual(next)
})

it('sets, changes and removes the second password and ends its sessions', async () => {
  const cookie = await login(owner)
  const state = async () => (await send('/api/settings/family', { cookie })).json()
  expect(await state()).toEqual({ active: false })
  for (const password of ['1234567', '', undefined, 12345678, 'x'.repeat(1025)]) expect((await setFamily(cookie, password)).status).toBe(400)
  const same = await setFamily(cookie, owner)
  expect([same.status, (await same.json()).message]).toEqual([400, '不能和你自己的登录密码相同'])
  expect(await state()).toEqual({ active: false })

  const set = await setFamily(cookie, family)
  expect([set.status, await set.json()]).toEqual([200, { active: true }])
  const file = join(data, 'secrets/family-password')
  expect(await readFile(file, 'utf8')).toMatch(/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}\n$/)
  await expectMode(file, 0o600)
  const first = await login(family)
  expect([await role(cookie), await role(first)]).toEqual(['owner', 'family'])
  expect((await setFamily(first, 'another-pass')).status).toBe(404)

  // A backup holds sessions, and must not bring back those of an earlier password.
  const copy = await backup(join(data, 'ledger.db'), join(data, 'backups'))
  expect((await setFamily(cookie, 'family-pass-2')).status).toBe(200)
  expect([await status(first), await status(cookie)]).toEqual([401, 200])
  expect((await tryLogin(family)).status).toBe(401)
  const second = await login('family-pass-2')
  await stop()
  await start()
  expect([await role(second), await role(cookie)]).toEqual(['family', 'owner'])
  await stop()
  await restore(join(data, 'ledger.db'), copy)
  await start()
  expect([await status(first), await role(cookie)]).toEqual([401, 'owner'])

  const third = await login('family-pass-2')
  expect(await (await send('/api/settings/family', { cookie, method: 'DELETE' })).json()).toEqual({ active: false })
  expect([await status(third), await status(cookie), (await tryLogin('family-pass-2')).status]).toEqual([401, 200, 401])
})

// What ba22be9 and 3dae313 ended with.
it.each(['20261223130000_private_names', '20261223150000_delete_transactions'])('keeps the sessions from %s as the owner\'s', async last => {
  await stop()
  const directory = await mkdtemp(join(root, 'migrations-'))
  await cp('prisma/migrations', directory, { recursive: true })
  for (const name of await readdir(directory)) if (/^\d/.test(name) && name > last) await rm(join(directory, name), { recursive: true })
  const file = join(data, 'ledger.db')
  await Promise.all(['', '-wal', '-shm'].map(end => rm(file + end, { force: true })))
  expect(migrate(file, directory).at(-1)).toBe(last)
  const token = 'ab'.repeat(32)
  const old = new Database(file)
  old.prepare('INSERT INTO sessions (id, expiresAt) VALUES (?, ?)').run(createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 60_000).toISOString())
  old.close()
  expect(migrate(file)).toContain('20261223160000_family_login')
  await start()
  expect(await role('ledger_session=' + token)).toBe('owner')
  expect((await setFamily('ledger_session=' + token, family)).status).toBe(200)
  expect(await role(await login(family))).toBe('family')
})

it('logs out one session only and refuses expired ones', async () => {
  const { cookie, relative } = await both()
  const other = await login(family)
  const out = await send('/api/logout', { cookie: relative, method: 'POST' })
  expect([out.status, await out.json()]).toEqual([201, { ok: true }])
  expect(out.headers.get('set-cookie')).toMatch(/^ledger_session=;.*Expires=Thu, 01 Jan 1970/)
  expect([await status(relative), await status(other), await status(cookie), await status('')]).toEqual([401, 200, 200, 401])
  const db = await connect(`file:${data}/ledger.db`)
  try {
    expect((await db.session.findMany()).map(item => item.role).sort()).toEqual(['family', 'owner'])
    await db.session.updateMany({ where: { role: 'family' }, data: { expiresAt: new Date(Date.now() - 1000) } })
  } finally { await db.$disconnect() }
  expect([await status(other), await status(cookie)]).toEqual([401, 200])
})

it('limits guessing for both passwords together and does not tell them apart', async () => {
  const { cookie } = await both()
  const answers = []
  for (let i = 0; i < 8; i++) {
    const response = await tryLogin(i % 2 ? 'wrong-password' : family + 'x')
    answers.push([response.status, await response.text()])
    // The holder of the second password cannot clear the count.
    if (i === 6) await login(family)
  }
  expect(new Set(answers.map(answer => JSON.stringify(answer)))).toEqual(new Set([JSON.stringify([401, '{"message":"Invalid password","error":"Unauthorized","statusCode":401}'])]))
  expect((await tryLogin('wrong-password')).status).toBe(429)
  await login(family)
  expect((await tryLogin('wrong-password')).status).toBe(429)
  await login(owner)
  expect((await tryLogin('wrong-password')).status).toBe(401)
  // Without a second password the answer is the same.
  await send('/api/settings/family', { cookie, method: 'DELETE' })
  const response = await tryLogin(family)
  expect([response.status, await response.text()]).toEqual(answers[0])
})

it('keeps settings to the page of the owner', async () => {
  const cookie = await login(owner)
  for (const method of ['PUT', 'DELETE']) {
    expect((await send('/api/settings/family', { method, body: { password: family } })).status).toBe(401)
    expect((await send('/api/settings/family', { method, cookie, body: { password: family }, headers: { origin: 'http://evil.example' } })).status).toBe(403)
  }
  expect(await (await send('/api/settings/family', { cookie })).json()).toEqual({ active: false })
})

it('closes a new route even when its path fits a listed one', () => {
  const context = (path: string, role: string, method = 'GET') => ({ switchToHttp: () => ({ getRequest: () => ({ method, originalUrl: '/api/accounts/export', route: { path }, res: { locals: { role } } }) }) }) as never
  const view = new FamilyView()
  expect(view.canActivate(context('/api/accounts/:id', 'family'))).toBe(true)
  expect(view.canActivate(context('/api/accounts/export', 'owner'))).toBe(true)
  expect(() => view.canActivate(context('/api/accounts/export', 'family'))).toThrow('Cannot GET /api/accounts/export')
})
