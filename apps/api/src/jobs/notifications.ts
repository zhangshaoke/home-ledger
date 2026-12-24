import SMTPConnection from 'nodemailer/lib/smtp-connection'
import MailComposer from 'nodemailer/lib/mail-composer'
import { Readable } from 'node:stream'
import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import type { Job } from '../ports'
import { localClock, monthDay } from './calendar'

type Kind = 'statements' | 'balances'
const messages = {
  statements: { subject: '账单导入提醒', text: '请导入上个月的账单。' },
  balances: { subject: '账户余额核对提醒', text: '请核对本月月末账户余额，并录入余额快照。' },
}

export interface Notifier {
  send(message: { id: string; subject: string; text: string }): Promise<void>
}

// A definitive SMTP rejection means the server did not accept the message.
export class DeliveryRejected extends Error {}
export class ReminderFailures extends Error {
  constructor(readonly summary: string) { super('Reminder delivery failed') }
}

export function smtpNotifier(env = process.env): Notifier | undefined {
  const { LEDGER_SMTP_HOST: host, LEDGER_SMTP_FROM: from, LEDGER_SMTP_TO: to,
    LEDGER_SMTP_USER: user, LEDGER_SMTP_PASSWORD: pass } = env
  if (!host) return
  const port = Number(env.LEDGER_SMTP_PORT ?? 465)
  const address = /^[^\s<>@,;]+@[^\s<>@,;]+$/
  if (!from || !to || !address.test(from) || !address.test(to) || Boolean(user) !== Boolean(pass) ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Incomplete SMTP configuration')
  }
  return {
    async send({ id, subject, text }) {
      const mime = new MailComposer({ from, to, subject, text, messageId: `<${id}@ledger.local>` }).compile()
      const message = await mime.build().catch(() => { throw new DeliveryRejected() })
      await new Promise<void>((resolve, reject) => {
        const smtp = new SMTPConnection({
          host, port, secure: port === 465, requireTLS: port !== 465,
          logger: false, debug: false, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
        })
        let started = false
        let completed = false
        // Nodemailer pulls the message only after the server has accepted the SMTP DATA command.
        const stream = Readable.from((function* () {
          started = true
          yield message
        })())
        const finish = (error?: SMTPConnection.SMTPError | null) => {
          if (completed) return
          completed = true
          stream.destroy()
          smtp.close()
          const response = error?.responseCode
          if (!error) resolve()
          else if (!started || response && response >= 400 && response < 600) reject(new DeliveryRejected())
          else reject(new Error('SMTP delivery could not be confirmed'))
        }
        const send = () => {
          if (!completed) smtp.send({ from, to: [to] }, stream, finish)
        }
        smtp.on('error', finish)
        smtp.connect(error => {
          if (completed) return
          if (error) return finish(error)
          if (user && pass) {
            smtp.login({ credentials: { user, pass } }, authError => {
              if (authError) finish(authError)
              else send()
            })
          } else {
            send()
          }
        })
      })
    },
  }
}

export class Reminders implements Job {
  readonly name = 'reminders'
  readonly cron = '* * * * *'

  constructor(private readonly db: PrismaClient, private readonly notifier: Notifier, private readonly now = () => new Date()) {}

  async run() {
    const { date, time } = localClock(this.now())
    const month = date.slice(0, 7)
    const activation = { kind_dueDate: { kind: 'activation', dueDate: '' } }
    const start = await this.db.notificationDelivery.findUnique({ where: activation }) ??
      await retryWrite(() => this.db.notificationDelivery.upsert({
        where: activation, create: { kind: 'activation', dueDate: '', status: month }, update: {},
      }))
    const due = [
      { kind: 'statements', day: 1, time: '09:00' },
      { kind: 'balances', day: 31, time: '20:00' },
    ] as const
    const deliveries = await this.db.notificationDelivery.findMany({
      where: { kind: { in: ['statements', 'balances'] } },
    })
    const recorded = new Map(deliveries.map(row => [row.kind + ':' + row.dueDate, row]))
    const failures: string[] = []
    for (let period = start.status; period <= month; period = monthDay(period, 1, 1).slice(0, 7)) {
      for (const reminder of due) {
        const dueDate = monthDay(period, reminder.day)
        if (dueDate > date || dueDate === date && time < reminder.time) continue
        const key = reminder.kind + ':' + dueDate
        const previous = recorded.get(key)
        if (previous?.status === 'sent') continue
        if (previous && (previous.failures >= 6 || ['uncertain', 'claimed'].includes(previous.status))) {
          failures.push(key)
          continue
        }
        if (previous?.retryAt && previous.retryAt > this.now()) {
          if (previous.failures >= 3) failures.push(key)
          continue
        }
        try {
          await this.deliver(reminder.kind, dueDate)
        } catch {
          failures.push(key)
        }
      }
    }
    if (failures.length) throw new ReminderFailures('failed: ' + failures.slice(-12).join(', '))
  }

  private async deliver(kind: Kind, dueDate: string) {
    const identity = { kind, dueDate }
    const claimed = await retryWrite(() => this.db.$executeRaw`
      INSERT INTO notification_deliveries (kind, dueDate, status) VALUES (${kind}, ${dueDate}, 'claimed')
      ON CONFLICT (kind, dueDate) DO UPDATE SET status = 'claimed'
      WHERE status = 'rejected' AND failures < 6 AND (retryAt IS NULL OR retryAt <= ${this.now()})
    `)
    if (!claimed) return
    const where = { kind_dueDate: identity }
    try {
      await this.notifier.send({ id: `ledger-${kind}-${dueDate}`, ...messages[kind] })
    } catch (error) {
      const status = error instanceof DeliveryRejected ? 'rejected' : 'uncertain'
      const delivery = await this.db.notificationDelivery.findUniqueOrThrow({ where })
      const failures = delivery.failures + 1
      const retryAt = status === 'rejected' && failures < 6
        ? new Date(+this.now() + 15 * 60_000 * 2 ** (failures - 1)) : null
      await retryWrite(() => this.db.notificationDelivery.update({ where, data: { status, failures, retryAt } }))
      throw error
    }
    await retryWrite(() => this.db.notificationDelivery.update({ where, data: { status: 'sent', retryAt: null } }))
  }
}
