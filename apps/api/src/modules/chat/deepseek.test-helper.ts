import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { join } from 'node:path'

type Sent = { role: string; content: string; tool_call_id?: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }
export type Body = Record<string, unknown> & { messages: Sent[]; tools: { type: string; function: { name: string; description: string; parameters: Record<string, unknown> } }[] }
type Reply = (response: ServerResponse, body: Body) => void | Promise<void>
export const key = 'fixture-chat-key'

const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const end = 'data: [DONE]\n\n'
/** Pieces cut in the middle of characters and lines, as a network does. */
async function drip(response: ServerResponse, text: string) {
  const bytes = Buffer.from(text)
  for (let at = 0; at < bytes.length; at += 37) {
    response.write(bytes.subarray(at, at + 37))
    if (at % 5 === 0) await new Promise(setImmediate)
  }
}
const pieces = (text: string) => text.match(/[^]{1,7}/gu) ?? []

export const says = (text: string | ((body: Body) => string), finish = 'stop'): Reply => async (response, body) => {
  await drip(response, ': keep-alive\n\n' + chunk({ role: 'assistant', content: '' }) + pieces(typeof text === 'string' ? text : text(body)).map(content => chunk({ content })).join('') + chunk({ content: '' }, finish) + end)
  response.end()
}
export const calls = (list: [name: string, input: object | string][], text = ''): Reply => async response => {
  const parts = list.flatMap(([name, input], index) => [
    chunk({ tool_calls: [{ index, id: `call_${index}`, type: 'function', function: { name, arguments: '' } }] }),
    ...pieces(typeof input === 'string' ? input : JSON.stringify(input)).map(piece => chunk({ tool_calls: [{ index, function: { arguments: piece } }] })),
  ])
  await drip(response, chunk({ role: 'assistant', content: text }) + parts.join('') + chunk({ content: '' }, 'tool_calls') + end)
  response.end()
}
/** The first characters of an answer, then what `then` does. */
export const begins = (text: string, then: (response: ServerResponse) => void = () => {}): Reply => async response => {
  await drip(response, chunk({ role: 'assistant', content: text }))
  // A closed socket would take text along that is still on its way.
  await new Promise(done => setTimeout(done, 100))
  then(response)
}
export const fails = (status: number): Reply => response => { response.writeHead(status).end(JSON.stringify({ error: { message: 'details with ' + key } })) }

/** Results of the functions in a request, by position. */
export const results = (body: Body) => body.messages.filter(item => item.role === 'tool').map(item => item.content)

export async function fakeDeepSeek(directory: string) {
  const [certificate, privateKey] = [join(directory, 'deepseek-cert.pem'), join(directory, 'deepseek-tls.pem')]
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', privateKey, '-out', certificate], { stdio: 'ignore' })
  const replies: Reply[] = []
  const bodies: Body[] = []
  const state = { closed: 0 }
  const server = createServer({ cert: await readFile(certificate), key: await readFile(privateKey) }, async (request, response) => {
    let text = ''
    for await (const bytes of request) text += bytes
    bodies.push(JSON.parse(text))
    response.on('close', () => { if (!response.writableEnded) state.closed++ })
    const reply = replies.shift()
    if (request.url !== '/chat/completions' || request.headers.authorization !== 'Bearer ' + key || !reply) response.writeHead(418).end()
    else await reply(response, bodies.at(-1)!)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    bodies, state, env: { DEEPSEEK_API_KEY: key, DEEPSEEK_BASE_URL: `https://127.0.0.1:${(server.address() as { port: number }).port}`, NODE_EXTRA_CA_CERTS: certificate },
    script: (...next: Reply[]) => { replies.splice(0, Infinity, ...next); bodies.length = 0; state.closed = 0 },
    close: () => { server.closeAllConnections(); server.close() },
  }
}
