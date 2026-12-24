import type { MailboxFailure } from '@ledger/shared'
import { ImapFlow } from 'imapflow'
import type { MailboxConfig } from './mailbox'

/** Carries a reason and never what the server or the library wrote, since that can repeat private data. */
export class MailboxError extends Error {
  constructor(readonly reason: MailboxFailure, readonly folders: string[] = []) {
    super('Mailbox scan failed')
  }
}

export function createClient({ connection }: MailboxConfig) {
  const client = new ImapFlow({
    ...connection, logger: false, disableAutoIdle: true, connectionTimeout: 8000,
    greetingTimeout: 8000, socketTimeout: 20_000,
    // 163 and 126 refuse to open a folder for a client that does not name itself (RFC 2971).
    clientInfo: { name: 'ledger', version: '1.0.0', vendor: 'ledger', os: false },
  })
  // ImapFlow can also report socket failures as events.
  client.on('error', () => {})
  return client
}

type ImapError = { code?: unknown; authenticationFailed?: boolean; responseStatus?: string; response?: unknown; responseText?: unknown }
const answer = (error: ImapError) => [error.response, error.responseText].filter(text => typeof text === 'string').join(' ')

function connectFailure(error: ImapError): MailboxFailure {
  if (error.authenticationFailed) {
    const text = answer(error)
    // QQ lists every possible reason in one sentence, which says nothing about this one.
    return /imap/i.test(text) && /disabled|not enabled|not open|未开启|未启用/i.test(text) && !/password/i.test(text) ? 'imap_off' : 'code'
  }
  return /CERT|^ERR_TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(String(error.code)) ? 'certificate' : 'network'
}

/** Logs in and opens the folder with EXAMINE, so the server itself refuses every change. */
export async function enterMailbox(client: ImapFlow, path: string) {
  try {
    await client.connect()
    // ImapFlow sends its ID before the login. The examples of Google and NetEase send it after, and NetEase says "Unsafe Login" without one.
    // A server that does not know the command answers BAD, which run() turns into false.
    client.capabilities.set('ID', true)
    await (client as unknown as { run(command: string, info: object): Promise<unknown> }).run('ID', client.clientInfo)
  } catch (error) {
    throw new MailboxError(connectFailure(error as ImapError))
  }
  try {
    return await client.mailboxOpen(path, { readOnly: true })
  } catch (error) {
    if (/unsafe login/i.test(answer(error as ImapError))) throw new MailboxError('unsafe')
    if (!client.usable || (error as ImapError).responseStatus !== 'NO') throw new MailboxError('network')
    const folders = await client.list().catch(() => [])
    throw new MailboxError('folder', folders.filter(folder => !folder.flags.has('\\Noselect')).map(folder => folder.path).slice(0, 20))
  }
}

export async function leaveMailbox(client: ImapFlow) {
  try {
    if (client.usable) await client.logout()
  } catch {
    // Failure to log out does not change a committed receipt.
  } finally {
    client.close()
  }
}
