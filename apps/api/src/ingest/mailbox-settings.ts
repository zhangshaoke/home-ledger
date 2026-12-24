import type { MailboxFailure, MailboxProvider, MailboxSenders } from '@ledger/shared'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { storeKey } from '../modules/settings/ai-key'
import { digest } from './archive'
import { mailboxConfig, type MailboxConfig } from './mailbox'

/** What the page saved. The code is in here, so this never leaves the server. */
export interface SavedMailbox {
  id: string
  savedAt: string
  provider: MailboxProvider
  /** as the owner typed it. The login name can be only a part of it. */
  address: string
  config: MailboxConfig
}

/** Written by the worker, read by the page. */
export interface MailboxStatus {
  /** the settings it belongs to */
  id: string
  source: 'saved' | 'env'
  address: string
  folder: string
  /** the last request to look at once that this look answered */
  request: string | null
  checkedAt: string
  error: MailboxFailure | null
  found: MailboxFound
  lastBillAt: string | null
}
export interface MailboxFound { bills: number; waiting: number; failed: number }
export const nothingFound: MailboxFound = { bills: 0, waiting: 0, failed: 0 }

export const mailAddress = /^[^\s<>@"',;]+@[^\s<>@"',;]+$/

/** The addresses that collectors of other people filter by. See docs/mailbox.md. */
export const defaultSenders: MailboxSenders = {
  wechat: 'wechatpay@tencent.com', alipay: 'service@mail.alipay.com', cmb: 'ccsvc@message.cmbchina.com', cmbDaily: 'ccsvc@message.cmbchina.com',
}

export function maskAddress(address: string) {
  const at = address.lastIndexOf('@')
  if (at < 0) return `${address.slice(0, 1)}***`
  return `${address.slice(0, at > 3 ? 2 : 1)}***${address.slice(at)}`
}

/** Files beside the other secrets. A backup of the database contains none of them. */
export class MailboxFiles {
  private readonly directory: string

  constructor(dataDir = process.env.LEDGER_DATA_DIR ?? './data') {
    this.directory = resolve(dataDir, 'secrets')
  }

  private async read<T>(name: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(join(this.directory, name), 'utf8')) as T
    } catch {
      return null
    }
  }
  private write(name: string, value: unknown) { return storeKey(join(this.directory, name), JSON.stringify(value)) }

  async saved() {
    const saved = await this.read<SavedMailbox>('mailbox.json')
    return saved?.id && saved.config?.connection?.auth ? saved : null
  }
  save(mailbox: Omit<SavedMailbox, 'id' | 'savedAt'>) {
    return this.write('mailbox.json', { ...mailbox, id: randomUUID(), savedAt: new Date().toISOString() } satisfies SavedMailbox)
  }
  async remove() {
    for (const name of ['mailbox.json', 'mailbox-status.json']) await rm(join(this.directory, name), { force: true })
  }

  /** The time of the last wish to look at once, as the page wrote it. */
  request() { return this.read<string>('mailbox-request.json') }
  ask() { return this.write('mailbox-request.json', new Date().toISOString()) }

  status() { return this.read<MailboxStatus>('mailbox-status.json') }
  report(status: MailboxStatus | null) {
    return status ? this.write('mailbox-status.json', status) : rm(join(this.directory, 'mailbox-status.json'), { force: true })
  }
}

export interface ActiveMailbox { id: string; source: 'saved' | 'env'; address: string; folder: string; config: MailboxConfig | null }

/** The page wins over .env. A null config stands for an incomplete .env. */
export async function activeMailbox(files: MailboxFiles, env = process.env): Promise<ActiveMailbox | null> {
  const saved = await files.saved()
  if (saved) return { id: saved.id, source: 'saved', address: maskAddress(saved.address), folder: saved.config.path, config: saved.config }
  if (!env.LEDGER_IMAP_HOST) return null
  const user = env.LEDGER_IMAP_USER ?? ''
  const folder = env.LEDGER_IMAP_MAILBOX || 'INBOX'
  let config: MailboxConfig | null = null
  try {
    config = mailboxConfig(env) ?? null
  } catch {
    // The worker shows this on the page instead of stopping every other job.
  }
  return { id: digest(JSON.stringify(['env', env.LEDGER_IMAP_HOST, user, folder, Boolean(config)])), source: 'env', address: maskAddress(user), folder, config }
}
