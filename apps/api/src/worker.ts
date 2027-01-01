import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { checkSchema, connect } from './database'
import { createIntake } from './ingest/intake'
import { MailboxCollector } from './ingest/mailbox-collector'
import { MailboxFiles } from './ingest/mailbox-settings'
import { backup, databasePath } from './jobs/backup'
import { localClock } from './jobs/calendar'
import { Reminders, smtpNotifier } from './jobs/notifications'
import { JobRunner } from './jobs/runner'
import { AdviceService } from './modules/advice/service'
import { BooksCheck } from './modules/journal/check'
import { InvestmentsService } from './modules/investments'
import { MetricsService } from './modules/metrics/metrics.service'
import { RecurringCharges } from './modules/recurring/recurring'
import { Eastmoney } from './market/eastmoney'
import { createFundJob } from './market/funds'
import { createPriceJobs } from './market/job'
import { createPetrolJob } from './market/petrol'
import { aiConfig, deepSeekJob } from './modules/settings/ai'
import type { Job } from './ports'
import { onParentShutdown } from './shutdown'

async function main() {
  const shutdown = new AbortController()
  const requestShutdown = () => shutdown.abort()
  process.once('SIGTERM', requestShutdown)
  process.once('SIGINT', requestShutdown)
  onParentShutdown(requestShutdown)

  const endpoint = process.env.WEB_HEALTH_URL ?? 'http://web:3000/api/health'
  let healthy = false
  for (let attempt = 0; attempt < 60 && !shutdown.signal.aborted; attempt++) {
    try {
      healthy = (await fetch(endpoint, { signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(2000)]) })).ok
    } catch {
      healthy = false
    }
    if (healthy) break
    await delay(1000, undefined, { signal: shutdown.signal }).catch(() => {})
  }
  if (shutdown.signal.aborted) return
  if (!healthy) throw new Error('Web health check did not succeed')

  const db = await connect()
  const runner = new JobRunner(db)
  let books: BooksCheck | undefined
  const server = createServer((request, response) => {
    response.statusCode = request.url === '/health' && !shutdown.signal.aborted ? 200 : 503
    response.end()
  })
  try {
    await checkSchema(db)
    if (shutdown.signal.aborted) return
    const data = process.env.LEDGER_DATA_DIR ?? './data'
    books = new BooksCheck(db, data)
    const { imports } = createIntake(db, data, () => books!.soon())
    const recurring = new RecurringCharges(db)
    const advance: Job = { name: 'recurring', cron: '0 8 * * *', run: () => recurring.advance() }
    const investments = new InvestmentsService(db)
    const advice = new AdviceService(db, new MetricsService(db, { investments }), investments, aiConfig())
    const petrol = createPetrolJob(db)
    const jobs: Job[] = [
      advance,
      ...createPriceJobs(db),
      createFundJob(db, new Eastmoney()),
      deepSeekJob(db, aiConfig()),
      advice.job(),
      books.job(),
      { name: 'backup', cron: '0 3 * * *', async run() {
        await backup(databasePath(), process.env.LEDGER_BACKUP_DIR ?? resolve(data, 'backups'))
      } },
    ]
    const mailbox = new MailboxCollector(db, imports, new MailboxFiles(data))
    jobs.push(mailbox)
    const notifier = smtpNotifier()
    const reminders = notifier && new Reminders(db, notifier)
    if (reminders) jobs.push(reminders)
    if (petrol) jobs.push(petrol)

    await new Promise<void>((ready, reject) => {
      server.once('error', reject)
      server.listen(Number(process.env.LEDGER_WORKER_HEALTH_PORT ?? 3001), '127.0.0.1', ready)
    })
    if (!shutdown.signal.aborted) {
      runner.start(jobs)
      // A computer that is switched off at night would never make the backup or fetch the closing prices.
      if (process.env.LEDGER_CATCH_UP === 'true') await runner.catchUp(jobs)
      if (reminders) void runner.trigger(reminders)
      // A province chosen on the page gets its price at once.
      const checkPetrol = async () => { if (await petrol?.missing()) void runner.trigger(petrol!) }
      await checkPetrol()
      if (localClock().time >= '08:00') void runner.trigger(advance)
      const watch = setInterval(() => {
        void mailbox.check(() => runner.trigger(mailbox))
        void checkPetrol().catch(() => {})
      }, 3000)
      shutdown.signal.addEventListener('abort', () => clearInterval(watch), { once: true })
      await new Promise<void>(done => shutdown.signal.addEventListener('abort', () => done(), { once: true }))
    }
  } finally {
    server.close()
    if (!(await runner.stop())) {
      console.error('Worker shutdown deadline exceeded')
      process.exit(1)
    }
    await books?.idle()
    await db.$disconnect()
    process.removeListener('SIGTERM', requestShutdown)
    process.removeListener('SIGINT', requestShutdown)
  }
}

void main().catch((error: { code?: unknown }) => {
  console.error('Worker startup failed. Check web health, schema and worker configuration.', typeof error?.code === 'string' ? error.code : '')
  process.exitCode = 1
})
