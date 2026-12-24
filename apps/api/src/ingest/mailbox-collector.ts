import type { PrismaClient } from '../generated/client'
import type { Intake, Job } from '../ports'
import { MailboxJob } from './mailbox'
import { MailboxError } from './mailbox-connection'
import { activeMailbox, nothingFound, type MailboxFiles } from './mailbox-settings'

/** Looks into whatever mailbox is set up at the moment. */
export class MailboxCollector implements Job {
  readonly name = 'mailbox'
  readonly cron = '*/15 * * * *'
  private current?: { id: string; job: MailboxJob }
  private handled?: string
  private checking = false

  constructor(private readonly db: PrismaClient, private readonly intake: Intake, private readonly files: MailboxFiles,
    private readonly env = process.env) {}

  async run() {
    const [mailbox, request, before] = await Promise.all([activeMailbox(this.files, this.env), this.files.request(), this.files.status()])
    if (!mailbox) {
      this.current = undefined
      if (before) await this.files.report(null)
      return
    }
    const { id, source, address, folder, config } = mailbox
    if (this.current?.id !== id) this.current = config ? { id, job: new MailboxJob(this.db, this.intake, config) } : undefined
    let found = nothingFound
    let failure: unknown
    try {
      if (!this.current) throw new MailboxError('settings')
      found = await this.current.job.run()
    } catch (error) {
      failure = error
    }
    // The owner changed the mailbox meanwhile. What this look says is about the old one.
    if ((await activeMailbox(this.files, this.env))?.id !== id) return
    const checkedAt = new Date().toISOString()
    await this.files.report({
      id, source, address, folder, request, checkedAt, found,
      error: failure ? failure instanceof MailboxError ? failure.reason : 'internal' : null,
      lastBillAt: found.bills + found.waiting > 0 ? checkedAt : before?.id === id ? before.lastBillAt : null,
    })
    if (failure) throw failure
  }

  /** Called every few seconds. Starts a look after a change on the page and after 现在收取. */
  async check(start: () => unknown) {
    if (this.checking) return
    this.checking = true
    try {
      const [mailbox, request] = await Promise.all([activeMailbox(this.files, this.env), this.files.request()])
      const wanted = JSON.stringify([mailbox?.id, request])
      if (wanted === this.handled) return
      if (this.current && this.current.id !== mailbox?.id) this.current.job.abort()
      if (start()) this.handled = wanted
    } finally {
      this.checking = false
    }
  }
}
