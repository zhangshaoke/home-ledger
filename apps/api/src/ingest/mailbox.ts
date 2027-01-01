import type { ImapFlow, ImapFlowOptions } from 'imapflow'
import { simpleParser } from 'mailparser'
import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { retryWrite } from '../database'
import type { MailReceipt, PrismaClient } from '../generated/client'
import type { Intake } from '../ports'
import { compressedLimit, digest, parseTimeoutMs } from './archive'
import { createClient, enterMailbox, leaveMailbox, MailboxError } from './mailbox-connection'
import type { MailContent, Senders } from './mailbox-parser'
import { dailyFile } from './providers/cmb-credit-daily/stored'
import type { MailboxFound } from './mailbox-settings'

const day = 86_400_000
const headerBatch = 200
const maxHeaderBytes = 16 * 1024
const maxRawBytes = Math.ceil(compressedLimit * 1.4) + 128 * 1024

export type MailboxConfig = {
  connection: Required<Pick<ImapFlowOptions, 'host' | 'port' | 'secure' | 'auth'>> & Pick<ImapFlowOptions, 'doSTARTTLS'>
  path: string
  lookbackDays?: number
  senders: Senders
  /** another own address. Of its mails only ZIP files with a password are taken. */
  forwarder?: string
}

export function mailboxConfig(env = process.env): MailboxConfig | undefined {
  if (!env.LEDGER_IMAP_HOST) return
  const { LEDGER_IMAP_HOST: host, LEDGER_IMAP_USER: user, LEDGER_IMAP_PASSWORD: pass } = env
  const port = Number(env.LEDGER_IMAP_PORT ?? 993)
  const lookbackDays = Number(env.LEDGER_IMAP_LOOKBACK_DAYS ?? 90)
  const senders: MailboxConfig['senders'] = {}
  for (const [provider, name] of [['wechat', 'WECHAT'], ['alipay', 'ALIPAY'], ['cmb', 'CMB'], ['cmbDaily', 'CMB_DAILY']] as const) {
    const address = env[`LEDGER_IMAP_${name}_FROM`]?.trim().toLowerCase()
    if (address && !/^[^\s<>@]+@[^\s<>@]+$/.test(address)) throw new Error('Invalid sender configuration')
    if (address) senders[provider] = address
  }
  if (!user || !pass || !Number.isInteger(port) || port < 1 || port > 65535 || !Object.keys(senders).length ||
    !Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 3650) {
    throw new Error('Incomplete IMAP configuration')
  }
  return {
    connection: { host, port, secure: true, auth: { user, pass } },
    path: env.LEDGER_IMAP_MAILBOX || 'INBOX', senders, lookbackDays,
  }
}

type Trusted = Pick<MailboxConfig, 'senders' | 'forwarder'>

function parseMail(raw: Buffer, trusted: Trusted) {
  return new Promise<MailContent>(resolve => {
    const worker = new Worker(join(__dirname, 'mailbox-parser.js'), {
      workerData: { raw, senders: trusted.senders, forwarder: trusted.forwarder }, resourceLimits: { maxOldGenerationSizeMb: 192 },
    })
    const finish = (result: MailContent) => {
      clearTimeout(timeout)
      void worker.terminate()
      resolve(result)
    }
    const fail = () => finish({ status: 'parse_failed' })
    const timeout = setTimeout(fail, parseTimeoutMs)
    worker.once('message', finish)
    worker.once('error', fail)
    worker.once('exit', fail)
  })
}

type MailIdentity = Pick<MailReceipt, 'mailbox' | 'uidValidity' | 'uid'>
type MailFailure = 'oversized' | 'parse_failed' | 'intake_failed' | 'daily_failed'

/** Reads one mailbox. It opens the folder read-only and leaves no mark in it. */
export class MailboxJob {
  /** Mails of others and mails without a statement, by UID. Only in memory, so a restart reads their sender once more. */
  private readonly passed = new Set<number>()
  private epoch = ''
  private client?: ImapFlow

  constructor(
    private readonly db: PrismaClient,
    private readonly intake: Intake,
    private readonly config: MailboxConfig,
    private readonly parse = parseMail,
    private readonly now = () => new Date(),
  ) {}

  abort() { this.client?.close() }

  async run(): Promise<MailboxFound> {
    const { connection, path } = this.config
    const mailbox = digest(JSON.stringify([connection.host.toLowerCase(), connection.port, connection.auth.user, path]))
    const client = this.client = createClient(this.config)
    const found: MailboxFound = { bills: 0, waiting: 0, failed: 0 }
    const deadline = setTimeout(() => client.close(), 120_000)
    try {
      const uidValidity = (await enterMailbox(client, path)).uidValidity.toString()
      if (this.epoch !== uidValidity) {
        this.epoch = uidValidity
        this.passed.clear()
      }
      const scope = { mailbox, uidValidity }
      const now = this.now()
      const retries = await this.db.mailReceipt.findMany({
        where: { ...scope, retryAt: { lte: now } }, orderBy: { retryAt: 'asc' }, take: 25,
      })
      for (const row of retries) await this.scan(client, row, row, found)

      const since = new Date(+now - (this.config.lookbackDays ?? 90) * day)
      const known = new Set((await this.db.mailReceipt.findMany({ where: scope, select: { uid: true } })).map(row => Number(row.uid)))
      const uids = (await client.search({ since }, { uid: true }) || []).filter(uid => !known.has(uid) && !this.passed.has(uid))
      let fetched = 0
      // What is left after 2000 senders or 50 mails follows with the next look.
      for (let start = 0; start < Math.min(uids.length, 2000); start += headerBatch) {
        const batch = uids.slice(start, start + headerBatch)
        const trusted = await this.trusted(client, batch)
        for (const uid of batch) {
          if (!trusted.has(uid)) {
            this.passed.add(uid)
            continue
          }
          if (++fetched > 50) return found
          await this.scan(client, { ...scope, uid: String(uid) }, null, found)
        }
      }
      return found
    } catch (error) {
      // Every failure of one mail has its receipt. What ends the whole look is the connection or the database.
      throw error instanceof MailboxError ? error : new MailboxError(client.usable ? 'internal' : 'network')
    } finally {
      await leaveMailbox(client)
      clearTimeout(deadline)
    }
  }

  /** Decides by the sender alone. For the own other address the subject has to name a statement too. */
  private async trusted(client: ImapFlow, uids: number[]) {
    const { senders, forwarder } = this.config
    const result = new Set<number>()
    const forwarded: number[] = []
    for (const [uid, from] of await this.headers(client, uids, 'from')) {
      const address = from.from?.value.length === 1 ? from.from.value[0].address?.toLowerCase() : undefined
      if (!address) continue
      if (Object.values(senders).includes(address)) result.add(uid)
      else if (address === forwarder) forwarded.push(uid)
    }
    if (forwarded.length) {
      for (const [uid, { subject }] of await this.headers(client, forwarded, 'subject')) if (/账单|流水|交易(?:明细|记录)/.test(subject ?? '')) result.add(uid)
    }
    return result
  }

  private async headers(client: ImapFlow, uids: number[], name: 'from' | 'subject') {
    const messages = await client.fetchAll(uids.join(','), { uid: true, headers: [name] }, { uid: true })
    if (!client.usable) throw new MailboxError('network')
    const result = new Map<number, Awaited<ReturnType<typeof simpleParser>>>()
    for (const { uid, headers } of messages) {
      if (headers && headers.length <= maxHeaderBytes) result.set(uid, await simpleParser(headers))
    }
    return result
  }

  private async scan(client: ImapFlow, identity: MailIdentity, existing: MailReceipt | null, found: MailboxFound) {
    const { mailbox, uidValidity, uid } = identity
    const key = { mailbox, uidValidity, uid }
    const where = { mailbox_uidValidity_uid: key }
    const metadata = await this.fetch(client, uid, { size: true })
    if (metadata === null) return this.failed(found, key, existing, 'parse_failed')
    if (!metadata) {
      if (!client.usable) throw new MailboxError('network')
      if (existing?.retryAt) await retryWrite(() => this.db.mailReceipt.update({ where, data: { retryAt: null } }))
      return
    }
    if (metadata.size === undefined || metadata.size > maxRawBytes) return this.failed(found, key, existing, 'oversized')
    const message = await this.fetch(client, uid, { source: { start: 0, maxLength: maxRawBytes + 1 } })
    if (!message || !message.source) {
      if (!client.usable) throw new MailboxError('network')
      return this.failed(found, key, existing, 'parse_failed')
    }
    if (message.source.length > maxRawBytes) return this.failed(found, key, existing, 'oversized')
    const content = await this.parse(message.source, this.config).catch(() => ({ status: 'parse_failed' } as const))
    if (content.status === 'ignored') {
      this.passed.add(Number(uid))
      if (existing) await retryWrite(() => this.db.mailReceipt.deleteMany({ where: key }))
      return
    }
    if (content.status === 'parse_failed' || content.status === 'oversized') return this.failed(found, key, existing, content.status)
    let waiting = false
    if (content.status === 'files') {
      try {
        for (const { filename, bytes } of content.files) {
          const result = await this.intake.receive(filename, Buffer.from(bytes))
          if (result.status === 'pending') return
          waiting ||= ['waiting_password', 'waiting_login', 'waiting_card'].includes(result.status)
          if (result.status === 'rejected') return this.failed(found, key, existing, filename === dailyFile ? 'daily_failed' : 'intake_failed')
        }
      } catch (error) {
        if ((error as { getStatus?: () => number })?.getStatus?.() === 409) {
          // An active import should be retried at the next poll without adding a failure.
          if (existing?.retryAt) await retryWrite(() => this.db.mailReceipt.update({
            where, data: { retryAt: new Date(+this.now() + 15 * 60_000) },
          }))
          return
        }
        return this.failed(found, key, existing, 'intake_failed')
      }
    }
    const data = { status: content.status === 'manual' ? 'manual' : 'saved', failures: 0, retryAt: null }
    await retryWrite(() => this.db.mailReceipt.upsert({ where, create: { ...key, ...data }, update: data }))
    if (content.status === 'manual') found.failed++
    else if (waiting) found.waiting++
    else found.bills++
  }

  private async fetch(client: ImapFlow, uid: string, query: Parameters<ImapFlow['fetchOne']>[1]) {
    try {
      return await client.fetchOne(uid, query, { uid: true })
    } catch (error) {
      if (!client.usable) throw error
      return null
    }
  }

  private async failed(found: MailboxFound, identity: MailIdentity, existing: MailReceipt | null, status: MailFailure) {
    found.failed++
    const failures = (existing?.failures ?? 0) + 1
    const retryAt = failures < 6 ? new Date(+this.now() + 30 * 60_000 * 2 ** (failures - 1)) : null
    const data = { status, failures, retryAt }
    await retryWrite(() => this.db.mailReceipt.upsert({
      where: { mailbox_uidValidity_uid: identity }, create: { ...identity, ...data }, update: data,
    }))
  }
}
