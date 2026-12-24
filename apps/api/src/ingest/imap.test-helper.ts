import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'

type Mail = { raw: Buffer; received: Date }
export const secret = 'synthetic-mail-password'

/** One header of a mail with the lines that continue it. */
function header(raw: Buffer, name: string) {
  const [head] = raw.toString('latin1').split('\r\n\r\n')
  return Buffer.from(`${new RegExp(`^${name}:.*(?:\\r\\n[ \\t].*)*`, 'im').exec(head)?.[0] ?? ''}\r\n\r\n`, 'latin1')
}

/** netease: opens no folder for a client that did not send its ID after the login */
export async function localImap({ tls, netease = false, refusal = '[AUTHENTICATIONFAILED] Login failed' }: { tls?: { cert: Buffer; key: Buffer }; netease?: boolean; refusal?: string } = {}) {
  const messages = new Map<number, Mail>()
  const sockets = new Set<Socket>()
  const state = { uidValidity: 10, disconnectOnFetch: false, accepted: secret }
  const commands: string[] = []
  /** what was read of which mail */
  const reads: string[] = []
  const serve = (socket: Socket) => {
    let loggedIn = false
    let identified = false
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    socket.write('* OK [CAPABILITY IMAP4rev1] Fake IMAP ready\r\n')
    let buffered = ''
    socket.setEncoding('utf8')
    socket.on('data', chunk => {
      buffered += chunk
      const lines = buffered.split('\r\n')
      buffered = lines.pop()!
      for (const line of lines) {
        const [tag, ...args] = line.split(' ')
        const command = args.join(' ')
        // Keep command verbs only, since credentials and potentially private data can be arguments.
        commands.push(/^UID [A-Z]+|^[A-Z]+/.exec(command)?.[0] ?? '')
        const respond = (value: string) => socket.write(`${value}\r\n`)
        const ok = () => respond(`${tag} OK done`)
        if (command === 'CAPABILITY') {
          respond('* CAPABILITY IMAP4rev1')
          ok()
        } else if (command.startsWith('LOGIN ')) {
          loggedIn = command.includes(state.accepted)
          if (loggedIn) ok()
          else respond(`${tag} NO ${refusal}`)
        } else if (netease && command.startsWith('ID ')) {
          identified ||= loggedIn && command.includes('"name" "ledger"')
          respond('* ID NIL')
          ok()
        } else if (/^(?:SELECT|EXAMINE) /.test(command) && netease && !identified) {
          respond(`${tag} NO ${args[0]} Unsafe Login. Please contact kefu@188.com for help`)
        } else if (/^(?:SELECT|EXAMINE) /.test(command) && !/ "?INBOX"?$/.test(command)) {
          respond(`${tag} NO folder does not exist`)
        } else if (/^(?:SELECT|EXAMINE) /.test(command)) {
          respond('* FLAGS (\\Seen)')
          respond(`* ${messages.size} EXISTS`)
          respond(`* OK [UIDVALIDITY ${state.uidValidity}] UIDs valid`)
          respond(`${tag} OK [${command.startsWith('EXAMINE') ? 'READ-ONLY' : 'READ-WRITE'}] done`)
        } else if (command.startsWith('UID SEARCH')) {
          const since = /SINCE "?([0-9]{1,2}-[A-Za-z]{3}-[0-9]{4})"?/i.exec(command)?.[1]
          const lower = Number(/\bUID (\d+):\*/i.exec(command)?.[1] ?? '1')
          const matches = [...messages].filter(([uid, message]) => uid >= lower &&
            (!since || message.received >= new Date(since + ' UTC'))).map(([uid]) => uid)
          respond(`* SEARCH${matches.length ? ' ' + matches.join(' ') : ''}`)
          ok()
        } else if (command.startsWith('UID FETCH')) {
          if (state.disconnectOnFetch) {
            state.disconnectOnFetch = false
            socket.destroy()
            break
          }
          const wanted = args[2].split(',').flatMap(range => {
            const [from, to = from] = range.split(':').map(Number)
            return Array.from({ length: to - from + 1 }, (_, i) => from + i)
          })
          for (const uid of wanted) {
            const message = messages.get(uid)
            if (!message) continue
            const name = /BODY\.PEEK\[HEADER\.FIELDS \((\w+)\)\]/i.exec(command)?.[1]
            const whole = !name && command.includes('BODY.PEEK')
            reads.push(`${uid} ${name?.toLowerCase() ?? (whole ? 'whole' : 'size')}`)
            if (name || whole) {
              const bytes = name ? header(message.raw, name) : message.raw
              socket.write(`* 1 FETCH (UID ${uid} ${name ? `BODY[HEADER.FIELDS (${name})]` : 'BODY[]<0>'} {${bytes.length}}\r\n`)
              socket.write(bytes)
              socket.write(')\r\n')
            } else {
              respond(`* 1 FETCH (UID ${uid} RFC822.SIZE ${message.raw.length})`)
            }
          }
          ok()
        } else if (command.startsWith('LIST ')) {
          if (command.endsWith('"*"')) for (const folder of ['INBOX', 'Bills']) respond(`* LIST () "/" ${folder}`)
          else respond('* LIST (\\Noselect) "/" ""')
          ok()
        } else if (command === 'LOGOUT') {
          respond('* BYE')
          ok()
          socket.end()
        } else {
          respond(`${tag} BAD unsupported`)
        }
      }
    })
  }
  const server = tls ? createTlsServer(tls, serve) : createServer(serve)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as { port: number }).port
  return {
    port, state, messages, commands, reads,
    add(uid: number, raw: Buffer, received = new Date()) { messages.set(uid, { raw, received }) },
    async close() { for (const socket of sockets) socket.destroy(); await new Promise<void>(done => server.close(() => done())) },
  }
}
