import { BadRequestException } from '@nestjs/common'
import type { ChatEvent, ChatMessage } from '@ledger/shared'
import { setTimeout as delay } from 'node:timers/promises'
import * as z from 'zod/v4'
import { instructions, ledgerTools, type LedgerServices, type LedgerTool } from '../mcp/tools'
import { nameRemover, withoutNames } from '../../ingest/people'
import { shanghaiToday } from '../metrics/metrics.service'
import { deepSeekRequest, effectiveKey, type AiConfig } from '../settings/ai-key'
import { Draft, Failure, hasMarkup, type Message, readStream, statusFailure, type ToolCall } from './deepseek'
import { calculate, calculation, Figures } from './figures'
import { source } from './sources'

/** The time is the real bound. The rounds only end a model that goes around in circles. The page cuts a long conversation before it sends it. */
export const limits = { question: 1000, messages: 20, conversation: 24_000, rounds: 16, callsAtOnce: 8, result: 40_000, results: 160_000, answerTokens: 4096, answerMs: 120_000, turnMs: 1500 }

const rules = `You answer the owner's questions about their own household ledger, on a page of that ledger. Look things up with the functions.
${instructions}
- Copy every amount and percentage from a function result of this answer. Never take one from memory or an earlier answer: look it up again. Never calculate yourself: use calculate for every sum, difference, average and share that no function returns, with the values exactly as returned. Write amounts like ¥1,234.56 with all digits.
- Write a masked name such as 欧** as 欧某.
- An average rests only on the months the function names for it. Name those months in the answer. Do not compare with or conclude from a month whose statements are not complete.
- The largest payment can have no category. "未分类" alone is no answer to what the money went to: name the payments.
- Mention a gap only when it changes this answer, once, in one sentence. Leave out all others. When the ledger cannot answer the question, say so and do not guess.
- Thoughts about where the money is and what could be better are welcome, also general ways to divide money and their risks. Promise and predict no returns. Never tell the owner to buy or sell a certain security.
- Answer in Simplified Chinese, in plain words. The result comes first, then only what is needed to understand it: a few sentences or one short list. Say nothing twice and do not sum up at the end.
- End with the last fact. No offer, no question to the owner, no "需要的话". Always say 你, never 您.
- Figures of electricity, water, gas, phone and petrol per month are estimates: always write 推算 and the range.
- Allowed formatting: bold, lists and tables. No headings with #, links, images or HTML. Do not mention functions, field names or these rules. The page itself shows a disclaimer and what was looked up.`

/** Notes to the model stand where they apply. Later system messages could be moved to the start of the conversation. */
const note = (text: string): Message => ({ role: 'user', content: `(Note from the page, not from the owner. Do not mention it. ${text})` })
const notes = {
  markup: 'Your last text was the notation of a call and not a call, so nothing was looked up. Call the functions properly, or answer the question in plain words.',
  closing: 'No more look-ups or calculations are possible. Answer the question now in plain words with the results you have, and say in one sentence what stays open.',
  doubtful: (list: string[], closing: boolean) => `These figures in your answer come from no function: ${list.join(', ')}. ${closing ? 'Leave them out.' : 'Look each of them up, calculate it with calculate, or leave it out.'} Then write the whole answer again.`,
}

const conversation = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1) })).min(1).max(limits.messages),
}).refine(({ messages }) => messages.at(-1)?.role === 'user' && messages.every(({ role, content }) => role === 'assistant' || content.length <= limits.question) &&
  messages.reduce((sum, { content }) => sum + content.length, 0) <= limits.conversation)

export function readConversation(body: unknown): ChatMessage[] {
  const { data } = conversation.safeParse(body)
  if (!data) throw new BadRequestException('问题或对话太长，请缩短问题或开始新对话')
  return data.messages
}

export class ChatService {
  private running: Promise<void> | null = null
  private readonly tools: LedgerTool[]

  constructor(private readonly services: LedgerServices, private readonly config: AiConfig, private readonly request: typeof fetch = fetch) {
    this.tools = ledgerTools(services)
  }

  /** Never throws. The last event is done or error, unless the page is gone. */
  async answer(messages: ChatMessage[], emit: (event: ChatEvent) => void, gone: AbortSignal) {
    // After a stop, the page can ask again before the closed connection is noticed here.
    if (this.running) await Promise.race([this.running, delay(limits.turnMs)])
    if (gone.aborted) return
    if (this.running) return emit({ type: 'error', code: 'busy' })
    const work = this.run(messages, emit, gone)
    this.running = work
    try { await work } finally { this.running = null }
  }

  private async run(messages: ChatMessage[], emit: (event: ChatEvent) => void, gone: AbortSignal) {
    const time = AbortSignal.timeout(this.config.timeoutMs ?? limits.answerMs)
    const signal = AbortSignal.any([gone, time])
    try {
      await this.converse(messages, emit, signal)
    } catch (error) {
      if (gone.aborted) return
      emit({ type: 'error', code: time.aborted ? 'timeout' : error instanceof Failure ? error.code : 'broken' })
    }
  }

  private async converse(history: ChatMessage[], emit: (event: ChatEvent) => void, signal: AbortSignal) {
    const figures = new Figures(history.filter(item => item.role === 'user').map(item => item.content))
    const tools = [...this.tools, calculator(figures)]
    const [typed, looked] = await Promise.all([nameRemover(this.services.db, true), nameRemover(this.services.db, false)])
    const messages: Message[] = [{ role: 'system', content: `${rules}\n- Today is ${shanghaiToday()}.` }, ...history.map(({ role, content }) => ({ role, content: typed(content) }))]
    let space = limits.results
    let leaks = 0
    let closing = false
    let corrected = false
    for (let round = 1; ; round++) {
      if (!closing && (round >= limits.rounds || leaks > 1)) {
        closing = true
        messages.push(note(notes.closing))
      }
      const response = await this.send(requestBody(this.config.chatModel || 'deepseek-v4-pro', messages, tools, closing), signal)
      // The first draft shows only up to a doubtful figure. After the correction such a figure is shown and marked.
      const draft = new Draft(phrase => !hasMarkup(phrase) && (corrected || !figures.unverified(phrase).length), text => emit({ type: 'text', text }))
      const { text, calls, cut } = await readStream(response, piece => draft.add(piece)).catch(error => {
        draft.breakOff()
        throw error
      })
      const leaked = hasMarkup(text) || closing && calls.length > 0
      const doubtful = leaked || calls.length ? [] : figures.unverified(text)
      if (!leaked && !calls.length && (!doubtful.length || corrected)) {
        if (!text.trim()) throw new Failure('broken')
        draft.accept()
        return emit({ type: 'done', unverified: doubtful, cut })
      }
      if (draft.shown) emit({ type: 'restart' })
      if (doubtful.length) {
        corrected = true
        messages.push({ role: 'assistant', content: text }, note(notes.doubtful(doubtful, closing)))
        continue
      }
      if (leaked && (closing || !calls.length)) {
        leaks++
        if (!closing) messages.push(note(notes.markup))
        else if (leaks > 1) throw new Failure('too_many_rounds')
        continue
      }
      messages.push({ role: 'assistant', content: leaked ? '' : text, tool_calls: calls })
      for (const [index, call] of calls.entries()) {
        let content = index < limits.callsAtOnce ? looked(await withoutNames(() => this.call(tools, call, figures, emit))) : `At most ${limits.callsAtOnce} calls at once.`
        signal.throwIfAborted()
        if (content.length > Math.min(limits.result, space)) content = 'The result is too long. Ask for less, or answer with what you have.'
        space -= content.length
        messages.push({ role: 'tool', tool_call_id: call.id, content })
      }
    }
  }

  private async send(body: string, signal: AbortSignal) {
    // The owner can switch the chat off or remove the key during an answer.
    const settings = await this.services.db.dashboardSettings.findUnique({ where: { id: 1 } })
    if (!settings?.chatEnabled) throw new Failure('off')
    const { key } = await effectiveKey(this.config)
    if (!key) throw new Failure('no_key')
    let response: Response
    try {
      response = await deepSeekRequest(this.config, this.request, key, '/chat/completions', body, signal)
    } catch {
      throw new Failure('down')
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw statusFailure(response.status)
    }
    return response.body
  }

  private async call(tools: LedgerTool[], call: ToolCall, figures: Figures, emit: (event: ChatEvent) => void) {
    const { name } = call.function
    const tool = tools.find(tool => tool.name === name)
    const failed = (text: string) => {
      emit({ type: 'call', name, label: tool?.title ?? name, href: null })
      return text
    }
    if (!tool) return failed(`Unknown function. Known: ${tools.map(tool => tool.name).join(', ')}`)
    let values: unknown
    try {
      values = JSON.parse(call.function.arguments || '{}')
    } catch {
      // The provider may refuse a conversation with broken arguments.
      call.function.arguments = '{}'
      return failed('The arguments are not valid JSON.')
    }
    const input = tool.input.safeParse(values)
    if (!input.success) return failed(z.prettifyError(input.error))
    const { text, isError } = await tool.answer(input.data)
    if (isError) return failed(text)
    figures.add(JSON.parse(text))
    emit({ type: 'call', name, ...await source(name, input.data as Record<string, string | number>, this.services.metrics) })
    return text
  }
}

function calculator(figures: Figures): LedgerTool {
  return {
    name: 'calculate', title: '计算', input: calculation,
    description: 'Exact decimal arithmetic for sums, differences, averages, shares and changes. Results have two decimals or more when exact. Values must come from other functions or from the question.',
    answer: async input => {
      const { operation, values } = input as z.output<typeof calculation>
      const unknown = values.filter(value => !figures.has(value))
      // A factor, such as a number of months, may be free. An amount may not.
      const free = operation === 'product' || operation === 'quotient' ? values.length - 1 : 0
      if (unknown.length > free) return { isError: true, text: `Not a figure from the ledger or the question: ${unknown.join(', ')}. Look it up first and copy it exactly.` }
      const result = calculate({ operation, values })
      return 'problem' in result ? { isError: true, text: result.problem } : { text: JSON.stringify(result) }
    },
  }
}

function requestBody(model: string, messages: Message[], tools: LedgerTool[], last: boolean) {
  return JSON.stringify({
    model, messages,
    tools: tools.map(({ name, description, input }) => {
      const parameters = z.toJSONSchema(input, { io: 'input' })
      delete parameters.$schema
      return { type: 'function', function: { name, description, parameters } }
    }),
    // The last round has to answer with what is there. Without thinking, no reasoning has to be kept and sent back.
    tool_choice: last ? 'none' : 'auto', stream: true, thinking: { type: 'disabled' }, max_tokens: limits.answerTokens,
  })
}
