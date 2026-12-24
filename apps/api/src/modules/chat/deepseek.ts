import type { ChatFailure } from '@ledger/shared'

export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

/** Carries only a code. Errors of the provider can quote the request or the key. */
export class Failure extends Error {
  constructor(readonly code: ChatFailure) { super(code) }
}

export function statusFailure(status: number) {
  if (status === 401 || status === 403) return new Failure('wrong_key')
  if (status === 402) return new Failure('no_balance')
  if (status === 429) return new Failure('too_many_requests')
  if (status === 408 || status === 504) return new Failure('timeout')
  return new Failure(status >= 500 ? 'down' : 'refused')
}

/** The model's own notation for calls, which it sometimes writes as text: <｜｜DSML｜｜ invoke name="…">, <tool_call> and the like. */
const markup = /<\s*\/?\s*(?:[｜|]|\w*[:_]?(?:function_calls?|tool_calls?|invoke|parameter)\b)|DSML/i
export const hasMarkup = (text: string) => markup.test(text)

/**
 * Passes an answer on in finished phrases, so that markup, figures and names are judged whole.
 * From the first phrase that must not be seen on, nothing passes any more.
 */
export class Draft {
  private held = ''
  private open = true
  /** something of it is on the page */
  shown = false

  constructor(private readonly allowed: (phrase: string) => boolean, private readonly show: (text: string) => void) {}

  add(piece: string) {
    this.held += piece
    this.pass(this.held.search(/[^\n，。；：！？、]*$/))
  }

  /** The rest of an answer that broke off. A tag that is still open may be markup. */
  breakOff() {
    if (!/<[^>]*$/.test(this.held)) this.pass(this.held.length)
  }

  /** The rest of an answer that was judged as a whole. */
  accept() {
    if (this.held) this.show(this.held)
  }

  private pass(length: number) {
    const phrase = this.held.slice(0, length)
    if (!phrase || !this.open) return
    this.open = this.allowed(phrase)
    if (!this.open) return
    this.held = this.held.slice(length)
    this.show(phrase)
    this.shown = true
  }
}

async function* dataLines(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffered = ''
  for await (const bytes of body) {
    buffered += decoder.decode(bytes, { stream: true })
    const lines = buffered.split(/\r?\n/)
    buffered = lines.pop()!
    // Lines that start with a colon only keep the connection open.
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim()
  }
}

/** Reads one streamed response. A stream that ends without a reason is broken. */
export async function readStream(body: ReadableStream<Uint8Array>, onText: (text: string) => void) {
  const calls: ToolCall[] = []
  let text = ''
  let finish: string | undefined
  for await (const data of dataLines(body)) {
    if (data === '[DONE]') break
    const choice = JSON.parse(data).choices?.[0]
    if (!choice) continue
    const { content, tool_calls: parts } = choice.delta ?? {}
    if (content) {
      text += content
      onText(content)
    }
    // The first piece of a call has its id and name, later ones only more of the arguments.
    for (const { index, id, function: piece } of parts ?? []) {
      const call = calls[index] ??= { id, type: 'function', function: { name: '', arguments: '' } }
      call.function.name += piece?.name ?? ''
      call.function.arguments += piece?.arguments ?? ''
    }
    finish = choice.finish_reason ?? finish
  }
  if (finish === 'content_filter') throw new Failure('refused')
  if (finish !== 'stop' && finish !== 'length' && finish !== 'tool_calls') throw new Failure('broken')
  return { text, calls: calls.filter(Boolean), cut: finish === 'length' }
}
