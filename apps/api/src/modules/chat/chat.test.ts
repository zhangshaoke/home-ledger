import type { AccountsOverview, CategorySummary, ChatEvent, ChatMessage, Investments, Settings } from '@ledger/shared'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { freePort } from '../../port.test-helper'
import { yuan } from '../mcp/answers'
import { household, injection, lastMonth, priceDates, privateNames, thisMonth, today } from '../mcp/mcp.test-helper'
import { instructions, type LedgerServices } from '../mcp/tools'
import { begins, calls, fails, fakeDeepSeek, key, results, says } from './deepseek.test-helper'
import { calculate, Figures } from './figures'
import { Draft, hasMarkup } from './deepseek'
import { ChatService, limits } from './service'

jest.setTimeout(60_000)

let root: string
let data: string
let logs = ''
let child: ChildProcess
let origin: string
let cookie: string
let deepSeek: Awaited<ReturnType<typeof fakeDeepSeek>>
const secret = 'synthetic-login-fixture'

async function start(env: Record<string, string> = deepSeek.env) {
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const salt = Buffer.alloc(16, 1)
  child = spawn(process.execPath, ['dist/main.js'], { env: { ...process.env, DEEPSEEK_API_KEY: '', DEEPSEEK_MODEL: 'other-model', DEEPSEEK_CHAT_MODEL: undefined, ...env, DATABASE_URL: `file:${data}/ledger.db`, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin,
    LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(secret, salt, 64).toString('hex')}` } })
  child.stderr!.on('data', bytes => { logs += bytes })
  child.stdout!.on('data', bytes => { logs += bytes })
  for (let i = 0; !(await fetch(origin + '/api/health').then(response => response.ok, () => false)); i++) {
    if (i > 600 || child.exitCode !== null) throw new Error('Test API did not start: ' + logs)
    await new Promise(done => setTimeout(done, 30))
  }
  const response = await fetch(origin + '/api/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }) })
  cookie = response.headers.get('set-cookie')!.split(';')[0]
}
async function stop() {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill()
  await once(child, 'exit')
}

// One household for all tests, since no conversation may change it.
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-chat-'))
  data = await mkdtemp(join(root, 'case-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${root}/seed.db` } })
  await copyFile(join(root, 'seed.db'), join(data, 'ledger.db'))
  deepSeek = await fakeDeepSeek(root)
  await start()
  await household(api)
  const db = await connect(`file:${data}/ledger.db`)
  try {
    const { id: securityId } = await db.security.findFirstOrThrow()
    await db.dailyPrice.createMany({ data: priceDates.map((date, i) => ({ securityId, date, price: BigInt(10_000 - i * 500) })) })
  } finally { await db.$disconnect() }
  await api('/settings', { chatEnabled: true }, 'PATCH')
})
beforeEach(() => { logs = '' })
afterEach(() => { expect(logs).toBe('') })
afterAll(async () => {
  await stop()
  deepSeek.close()
  await rm(root, { recursive: true, force: true })
})

async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const form = body instanceof FormData
  const response = await fetch(origin + '/api' + path, { method, headers: { cookie, origin, ...(body !== undefined && !form && { 'content-type': 'application/json' }) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body) })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}
const post = (messages: unknown, init: RequestInit = {}) => fetch(origin + '/api/chat', { method: 'POST', body: JSON.stringify({ messages }), ...init,
  headers: { cookie, origin, 'content-type': 'application/json', ...init.headers } })
const label = (month: string) => `${month.slice(0, 4) === today.slice(0, 4) ? '' : month.slice(0, 4) + ' 年 '}${Number(month.slice(5))} 月`
const question = (content: string): ChatMessage[] => [{ role: 'user', content }]
async function ask(content: string | ChatMessage[] = '我的钱现在都放在哪') {
  const response = await post(typeof content === 'string' ? question(content) : content)
  expect(response.status).toBe(200)
  const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as ChatEvent)
  const text = events.slice(events.map(event => event.type).lastIndexOf('restart') + 1).map(event => event.type === 'text' ? event.text : '').join('')
  return { events, text, last: events.at(-1), looked: events.filter(event => event.type === 'call') }
}

it('answers with the figures of the pages, through one and through several calls', async () => {
  const [accounts, spending, before, investments] = await Promise.all([
    api<AccountsOverview>(`/accounts?month=${thisMonth}`), api<CategorySummary>(`/categories/summary?month=${lastMonth}&kind=expense`),
    api<CategorySummary>(`/categories/summary?month=${priceDates[0].slice(0, 7)}&kind=expense`), api<Investments>(`/investments?month=${thisMonth}`),
  ])
  deepSeek.script(calls([['list_accounts', {}]]), says(body => `净资产是 **¥${JSON.parse(results(body)[0]).net_worth.total}**。`))
  const one = await ask()
  expect(one.text).toBe(`净资产是 **¥${yuan(accounts.netWorth.value.cents!)}**。`)
  expect(one.last).toEqual({ type: 'done', unverified: [], cut: false })
  expect(one.looked).toEqual([{ type: 'call', name: 'list_accounts', label: '账户余额', href: '/accounts' }])

  deepSeek.script(
    calls([['get_spending', { month: lastMonth }], ['get_investments', {}]], '我先看看，大概 ¥99.99。'),
    async (response, body) => {
      const { months } = JSON.parse(results(body)[0])
      await calls([['calculate', { operation: 'difference', values: [months[0].total, months[1].total] }]])(response, body)
    },
    says(body => {
      const [spent, invested, more] = results(body).map(text => JSON.parse(text))
      return `| 项目 | 金额 |\n|---|---|\n| 支出 | ¥${spent.months[0].total} |\n| 多花 | ¥${more.result} |\n| 证券 | ${invested.total_return} 元 |`
    }))
  const several = await ask('上个月比前一个月多花了多少，证券亏了多少')
  expect(several.text).toContain(`¥${yuan(spending.total.value.cents!)}`)
  expect(several.text).toContain(`¥${yuan(spending.total.value.cents! - before.total.value.cents!)}`)
  expect(investments.totalReturn.value.cents).toBeLessThan(0)
  expect(several.text).toContain(`${yuan(investments.totalReturn.value.cents!)} 元`)
  expect(several.text).not.toContain('99.99')
  expect(several.last).toEqual({ type: 'done', unverified: [], cut: false })
  expect(several.looked.map(event => event.name)).toEqual(['get_spending', 'get_investments', 'calculate'])
  expect(several.looked[0]).toMatchObject({ label: `${label(before.month)}和 ${label(lastMonth)}支出`, href: `/transactions/categories?month=${lastMonth}&kind=expense` })
  expect(deepSeek.bodies).toHaveLength(3)
})

it('names amounts that no function returned', async () => {
  const text = '你有 ¥62,345.67，约 6.23 万元，另有 ¥1,234,567.89。每月存 5000 元，占 20%。'
  deepSeek.script(calls([['list_accounts', {}], ['calculate', { operation: 'sum', values: ['62345.67', '1000000.00'] }]]), says(text), says(text))
  const { last } = await ask('如果每月存 5000 元呢')
  expect(last).toEqual({ type: 'done', unverified: ['¥1,234,567.89', '20%'], cut: false })
  expect(results(deepSeek.bodies[1])[1]).toBe('Not a figure from the ledger or the question: 1000000.00. Look it up first and copy it exactly.')
})

it('sends doubtful figures back once, before the page shows them', async () => {
  deepSeek.script(calls([['list_accounts', {}]]), says('先说结果。\n净资产约 ¥99,999.00，活钱占 77%。'), calls([['calculate', { operation: 'share', values: ['62345.67', '62345.67'] }]]), says('你有 ¥62,345.67，占 100%。'))
  const { events, text, last } = await ask()
  expect(text).toBe('你有 ¥62,345.67，占 100%。')
  expect(last).toEqual({ type: 'done', unverified: [], cut: false })
  expect(JSON.stringify(events)).not.toMatch(/99,999|77%/)
  const [draft, note] = deepSeek.bodies[2].messages.slice(-2)
  expect(draft).toEqual({ role: 'assistant', content: '先说结果。\n净资产约 ¥99,999.00，活钱占 77%。' })
  expect(note).toMatchObject({ role: 'user', content: expect.stringContaining('¥99,999.00, 77%') })
  expect(deepSeek.bodies[2].tool_choice).toBe('auto')
})

const markup = '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="calculate">\n<｜｜DSML｜｜ parameter name="operation" string="true">晚饭，divide</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>'

it('never shows markup of calls and asks again', async () => {
  deepSeek.script(calls([['list_recurring', {}]], '看一下，' + markup), says('我算一下。\n\n' + markup), says('每月 ¥25.00。'))
  const { events, text, last } = await ask()
  expect(text).toBe('每月 ¥25.00。')
  expect(last).toEqual({ type: 'done', unverified: [], cut: false })
  expect(JSON.stringify(events)).not.toMatch(/DSML|｜|divide/)
  expect(JSON.stringify(deepSeek.bodies.at(-1)!.messages)).not.toContain('DSML')
  expect(deepSeek.bodies.at(-1)!.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('nothing was looked up') })

  // Markup again and again ends in a plain error, long before the last round.
  deepSeek.script(...Array(3).fill(says(markup)))
  expect((await ask()).events).toEqual([{ type: 'error', code: 'too_many_rounds' }])
  expect(deepSeek.bodies.map(body => body.tool_choice)).toEqual(['auto', 'auto', 'none'])
  // An answer that breaks off inside a marker does not show its beginning.
  deepSeek.script(begins('前半句。<｜｜DS', response => response.destroy()))
  expect(await ask()).toMatchObject({ text: '前半句。', last: { type: 'error', code: 'broken' } })
})

it('recognizes markup in pieces of any size and leaves other signs alone', () => {
  for (const text of ['好。\n' + markup, '<｜tool▁calls▁begin｜>x', '< | DSML | invoke>', '<tool_call>{"name":"x"}</tool_call>', '<function_calls>', '好，</｜end｜>']) for (let size = 1; size <= text.length; size++) {
    let shown = ''
    const draft = new Draft(phrase => !hasMarkup(phrase), piece => { shown += piece })
    for (let at = 0; at < text.length; at += size) draft.add(text.slice(at, at + size))
    draft.breakOff()
    expect(hasMarkup(text)).toBe(true)
    expect(['', '好。\n', '好，']).toContain(shown)
  }
  for (const text of ['余额 < 100 元', 'A｜B', '| a | b |', '<img src=x>', '3 <= 5']) expect(hasMarkup(text)).toBe(false)
})

it('sends exactly the rules, the conversation, the functions and their results', async () => {
  const history: ChatMessage[] = [{ role: 'user', content: '你好' }, { role: 'assistant', content: '你好，想看什么？' }, { role: 'user', content: '流水里有什么' }]
  deepSeek.script(calls([['list_transactions', { month: lastMonth }]]), says('有几笔。'))
  await ask(history)
  const [first, second] = deepSeek.bodies
  expect(Object.keys(first).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream', 'thinking', 'tool_choice', 'tools'])
  expect(first).toMatchObject({ model: 'deepseek-v4-pro', stream: true, thinking: { type: 'disabled' }, tool_choice: 'auto', max_tokens: limits.answerTokens })
  expect(first.messages).toEqual([{ role: 'system', content: expect.stringContaining(instructions) }, ...history])
  expect(first.messages[0].content).toContain(`Today is ${today}.`)
  expect(first.tools.map(tool => tool.function.name)).toEqual(['get_overview', 'list_accounts', 'get_net_worth_history', 'get_spending', 'list_transactions', 'get_investments', 'list_recurring', 'get_utilities', 'get_findings', 'get_data_status', 'explain_balance', 'list_card_bills', 'get_coverage', 'get_transaction', 'list_open_questions', 'list_category_rules', 'calculate'])
  for (const tool of first.tools) {
    expect(Object.keys(tool)).toEqual(['type', 'function'])
    expect(tool.function.parameters).toMatchObject({ type: 'object', additionalProperties: false })
  }
  expect(second.messages).toEqual([...first.messages,
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'list_transactions', arguments: JSON.stringify({ month: lastMonth }) } }] },
    { role: 'tool', tool_call_id: 'call_0', content: expect.any(String) }])
  const sent = JSON.stringify(deepSeek.bodies)
  for (const name of privateNames) expect(sent).not.toContain(name)
  expect(sent).not.toContain('6222021234567890123')
  expect(sent).not.toContain(key)
  expect(sent).not.toContain('synthetic')
  const { transactions } = JSON.parse(results(second)[0])
  expect(transactions).toEqual(expect.arrayContaining([expect.objectContaining({ merchant: '欧**', name_masked: true }), expect.objectContaining({ merchant: '海底捞火锅', amount: '-410.00', description: '卡号[number]' })]))
  // An instruction in a merchant name arrives only as data in the result of a function.
  expect(second.messages.filter(item => item.content.includes(injection)).map(item => item.role)).toEqual(['tool'])
})

it('tells the model about wrong calls and goes on', async () => {
  deepSeek.script(
    calls([['delete_ledger', {}], ['get_spending', { months: 99 }], ['get_spending', '{"months":'], ['get_spending', { category: '不存在' }], ['calculate', { operation: 'sum', values: ['一', '2'] }], ['list_transactions', { search: injection.slice(0, 8) }]]),
    says('好。'))
  const { last, looked } = await ask()
  expect(last).toMatchObject({ type: 'done' })
  expect(results(deepSeek.bodies[1])).toEqual([expect.stringContaining('Unknown function. Known: get_overview'), expect.stringContaining('<=12'), 'The arguments are not valid JSON.', expect.stringContaining('餐饮'),
    expect.stringContaining('plain decimal'), expect.stringContaining(injection)])
  expect(deepSeek.bodies[1].messages.at(-7)!.tool_calls![2].function.arguments).toBe('{}')
  expect(looked.map(event => event.href)).toEqual([null, null, null, null, null, `/transactions?${new URLSearchParams({ q: injection.slice(0, 8) })}`])

  deepSeek.script(calls(Array.from({ length: 10 }, () => ['list_recurring', {}] as [string, object])), says('好。'))
  await ask()
  expect(results(deepSeek.bodies[1]).slice(8)).toEqual(Array(2).fill('At most 8 calls at once.'))
})

it('ends the look-ups after a fixed number of rounds, with an answer or an error', async () => {
  const again = calls([['list_recurring', {}]])
  deepSeek.script(...Array(limits.rounds - 1).fill(again), says(markup), says('每月 ¥25.00。'))
  expect(await ask()).toMatchObject({ text: '每月 ¥25.00。', last: { type: 'done' } })
  expect(deepSeek.bodies.at(-1)!.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('No more look-ups') })
  deepSeek.script(...Array(limits.rounds + 1).fill(again))
  expect((await ask()).last).toEqual({ type: 'error', code: 'too_many_rounds' })
  expect(deepSeek.bodies.map(body => body.tool_choice)).toEqual([...Array(limits.rounds - 1).fill('auto'), 'none', 'none'])
})

it.each([[401, 'wrong_key'], [402, 'no_balance'], [429, 'too_many_requests'], [500, 'down'], [503, 'down'], [504, 'timeout'], [400, 'refused'], [422, 'refused']])('turns status %i into %s', async (status, code) => {
  deepSeek.script(fails(status))
  expect((await ask()).events).toEqual([{ type: 'error', code }])
})

it('keeps the text of an answer that breaks off, is too long or is refused', async () => {
  deepSeek.script(begins('前半句', response => response.destroy()))
  expect(await ask()).toMatchObject({ text: '前半句', last: { type: 'error', code: 'broken' } })
  deepSeek.script(begins('前半句', response => response.end()))
  expect(await ask()).toMatchObject({ text: '前半句', last: { type: 'error', code: 'broken' } })
  deepSeek.script(begins('前半句', response => response.end('data: {"error":{"message":"x"}}\n\n')))
  expect(await ask()).toMatchObject({ text: '前半句', last: { type: 'error', code: 'broken' } })
  deepSeek.script(says('很长', 'length'))
  expect(await ask()).toMatchObject({ text: '很长', last: { type: 'done', cut: true } })
  deepSeek.script(says('不', 'content_filter'))
  expect((await ask()).last).toEqual({ type: 'error', code: 'refused' })
  deepSeek.script(says('没说完', 'insufficient_system_resource'))
  expect((await ask()).last).toEqual({ type: 'error', code: 'broken' })
  deepSeek.script(response => { response.destroy() })
  expect((await ask()).last).toEqual({ type: 'error', code: 'down' })
})

it('answers one question at a time and stops DeepSeek when the page stops', async () => {
  deepSeek.script(begins('开始，'), says('下一个'))
  const page = new AbortController()
  const running = await post(question('一'), { signal: page.signal })
  const reader = running.body!.getReader()
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('开始')
  expect((await ask('二')).events).toEqual([{ type: 'error', code: 'busy' }])
  expect(deepSeek.state.closed).toBe(0)
  page.abort()
  // The next question may follow at once.
  expect((await ask('三')).text).toBe('下一个')
  expect(deepSeek.state.closed).toBe(1)
  expect(deepSeek.bodies).toHaveLength(2)
})

it('gives up after the time limit and does not start for a page that is gone', async () => {
  const services = { db: { dashboardSettings: { findUnique: async () => ({ chatEnabled: true }) } } } as unknown as LedgerServices
  const waits = jest.fn((_: unknown, init?: RequestInit) => new Promise<Response>((_, fail) => init!.signal!.addEventListener('abort', () => fail(new Error('aborted')))))
  const chat = new ChatService(services, { apiKey: key, timeoutMs: 50 }, waits as typeof fetch)
  const events: ChatEvent[] = []
  await chat.answer(question('一'), event => events.push(event), new AbortController().signal)
  expect(events).toEqual([{ type: 'error', code: 'timeout' }])
  await chat.answer(question('一'), event => events.push(event), AbortSignal.abort())
  expect(events).toHaveLength(1)
  expect(waits).toHaveBeenCalledTimes(1)
})

it('serves only a logged-in page and only within its limits', async () => {
  deepSeek.script()
  expect((await post(question('一'), { headers: { cookie: '' } })).status).toBe(401)
  expect((await post(question('一'), { headers: { origin: 'http://evil.example' } })).status).toBe(403)
  for (const messages of [undefined, [], [{ role: 'system', content: 'x' }], [{ role: 'assistant', content: 'x' }], question(' '), question('长'.repeat(limits.question + 1)), Array(limits.messages + 1).fill(question('一')[0]),
    [{ role: 'assistant', content: '长'.repeat(limits.conversation) }, ...question('一')]]) expect((await post(messages)).status).toBe(400)
  expect(deepSeek.bodies).toHaveLength(0)
})

it('looks at the evidence but cannot change anything', async () => {
  deepSeek.script(calls([['get_coverage', {}], ['list_card_bills', {}], ['list_open_questions', {}], ['list_category_rules', {}], ['explain_balance', { account: '微信零钱' }]]), says('看过了。'))
  const { looked, last } = await ask('对一下账')
  expect(last).toMatchObject({ type: 'done' })
  expect(looked).toMatchObject([{ label: '哪些日子有账单', href: '/import' }, { label: '信用卡账单和之后的还款' }, { label: '待处理' }, { label: '分类规则' }, { label: '微信零钱的余额怎么来的', href: expect.stringMatching(/^\/transactions\?account=/) }])

  const files = () => Promise.all(['ledger.db', 'ledger.db-wal'].map(async name => createHash('sha256').update(await readFile(join(data, name))).digest('hex')))
  const before = await files()
  const change = { reason: '合成的理由', run: 'chat', request_key: 'chat-key-1', type: 'expense', date: '2026-01-01', amount: '1.00', account: '微信零钱', merchant: '合成' }
  deepSeek.script(calls([['add_payment', change], ['undo_changes', { run: 'chat', reason: '合成的理由' }]]), says('做不到。'))
  await ask('记一笔')
  const { tools, messages } = deepSeek.bodies.at(-1)!
  expect(tools.map(tool => tool.function.name).filter(name => /^(?:add|edit|save|remove|change|correct|link|merge|separate|enter|accept|answer|create|set|undo)_|^list_changes$/.test(name))).toEqual([])
  const answers = messages.filter(item => item.role === 'tool').map(item => item.content)
  expect(answers).toEqual([expect.stringMatching(/unknown/i), expect.stringMatching(/unknown/i)])
  expect(await files()).toEqual(before)
})

it('changes nothing in the database but the notice', async () => {
  const files = () => Promise.all(['ledger.db', 'ledger.db-wal'].map(async name => createHash('sha256').update(await readFile(join(data, name))).digest('hex')))
  const before = await files()
  const names = ['get_overview', 'list_accounts', 'get_net_worth_history', 'get_spending', 'list_transactions', 'get_investments', 'list_recurring', 'get_findings', 'get_data_status']
  deepSeek.script(calls(names.slice(0, 5).map(name => [name, {}])), calls(names.slice(5).map(name => [name, {}])), says('![x](https://evil.example/?a=1) [y](https://evil.example)'))
  const { looked, last } = await ask()
  expect(last).toMatchObject({ type: 'done' })
  expect(looked.map(event => event.name)).toEqual(names)
  for (const { href } of looked) expect(href).toMatch(/^\//)
  expect(await files()).toEqual(before)

  const settings = await api<Settings>('/settings')
  expect(await api<Settings>('/settings', { chatEnabled: false }, 'PATCH')).toEqual({ ...settings, chatEnabled: false })
  deepSeek.script()
  expect((await ask()).events).toEqual([{ type: 'error', code: 'off' }])
  expect(deepSeek.bodies).toHaveLength(0)
  await api('/settings', { chatEnabled: true }, 'PATCH')
  await stop()
  await start({})
  expect((await ask()).events).toEqual([{ type: 'error', code: 'no_key' }])
})

it('never sends the names of the two people', async () => {
  await stop()
  await start()
  await api('/settings', { people: ['小满', '阿Ray'] }, 'PATCH')
  const { id } = await api<{ id: string }>('/accounts', { name: '示例银行', group: 'bank', mode: 'manual', personId: 2 })
  await api('/accounts', { name: '小满的零花钱', group: 'bank', mode: 'manual', personId: 1 })
  const reads = Object.keys({ list_accounts: 0, get_overview: 0, get_data_status: 0, get_coverage: 0, get_findings: 0, get_investments: 0, list_open_questions: 0 })
  deepSeek.script(calls(reads.map(name => [name, {}])), calls([['explain_balance', { account: '示例银行（家人）' }]]), says('在家人的示例银行里。'))
  const { last, text } = await ask([{ role: 'user', content: '阿Ray 和小满的钱在哪' }, { role: 'assistant', content: '小满有钱。' }, { role: 'user', content: '阿ray呢' }])
  expect(last).toMatchObject({ type: 'done' })
  expect(text).toBe('在家人的示例银行里。')
  const sent = JSON.stringify(deepSeek.bodies)
  expect(sent).not.toMatch(/小满|阿ray|老婆/i)
  expect(deepSeek.bodies.at(-1)!.messages.filter(item => item.role === 'user').map(item => item.content)).toEqual(['家人 和本人的钱在哪', '家人呢'])
  expect(JSON.parse(results(deepSeek.bodies.at(-1)!).at(-1)!)).toMatchObject({ account: { id, name: '示例银行（家人）' } })
  expect(results(deepSeek.bodies.at(-1)!)[0]).toContain('"person":"家人"')
  // The page itself has the names.
  expect(JSON.stringify(await api('/accounts'))).toContain('"person":"阿Ray"')
})

it('calculates exactly', () => {
  const run = (operation: Parameters<typeof calculate>[0]['operation'], ...values: string[]) => calculate({ operation, values })
  expect(run('sum', '0.10', '0.20', '-1000000000000.05')).toEqual({ result: '-999999999999.75' })
  expect(run('difference', '100.00', '0.01', '99.99')).toEqual({ result: '0.00' })
  expect(run('product', '1234.5678', '-2')).toEqual({ result: '-2469.14' })
  expect(run('quotient', '-10.00', '3')).toEqual({ result: '-3.33' })
  expect(run('share', '1.00', '3.00')).toEqual({ result: '33.33%' })
  expect(run('change', '-200', '-100')).toEqual({ result: '50.00%' })
  expect(run('difference', '100%', '17.96%')).toEqual({ result: '82.04%' })
  expect(run('product', '1000.00', '45.5%')).toEqual({ result: '455.00' })
  expect(run('quotient', '10.00', '50%')).toEqual({ result: '20.00' })
  expect(run('sum', '1.00', '5%')).toEqual({ problem: 'sum cannot mix percentages and amounts' })
  expect(run('change', '0', '1')).toEqual({ problem: 'Division by zero' })
  expect(run('share', '1', '2', '3')).toEqual({ problem: 'share takes exactly two values' })
})

it('recognizes amounts in an answer', () => {
  const figures = new Figures(['我想存 2 万'])
  figures.add({ total: '-12345.67', merchant: '777.77', name: '888.88', share: '45.6%', gaps: [{ detail: '3 spending rows with a total of 66.60 CNY have no category.' }] })
  expect(figures.unverified('¥12,345.67、-12345.67 元、−¥12,345.67、约 12,346 元、1.23 万元、2 万、66.60')).toEqual([])
  expect(figures.unverified('¥12,345.68、777.77、888.88 元、1.24 万、500 块')).toEqual(['¥12,345.68', '777.77', '888.88 元', '1.24 万', '500 块'])
  expect(figures.unverified('2026-12-23 有 3 笔，备用金留 3 到 6 个月，12 月')).toEqual([])
  // Digits may be rounded or cut, but not changed. An amount is no percentage.
  expect(figures.unverified('¥12,345、1.2 万、¥12,346')).toEqual([])
  expect(figures.unverified('¥12,344、¥12,347、¥12,345.66')).toEqual(['¥12,344', '¥12,347', '¥12,345.66'])
  expect(figures.unverified('45.6%、46%、45 ％、100%')).toEqual([])
  expect(figures.unverified('47%、45.7%、66.60%、¥45.60、30%–40%')).toEqual(['47%', '45.7%', '66.60%', '¥45.60', '30%', '40%'])
})
