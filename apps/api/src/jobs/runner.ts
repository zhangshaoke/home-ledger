import { CronJob, CronTime } from 'cron'
import { setTimeout as delay } from 'node:timers/promises'
import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import type { Job } from '../ports'
import { timezone } from './calendar'
import { ReminderFailures } from './notifications'

export class JobRunner {
  private readonly schedules: CronJob[] = []
  private readonly active = new Map<string, Promise<void>>()
  private stopping = false

  constructor(private readonly db: PrismaClient) {}

  start(jobs: Job[]) {
    if (new Set(jobs.map(job => job.name)).size !== jobs.length) throw new Error('Duplicate job name')
    this.schedules.push(...jobs.map(job => CronJob.from({
      cronTime: job.cron, timeZone: timezone, onTick: () => { void this.trigger(job) },
    })))
    for (const schedule of this.schedules) schedule.start()
  }

  /** Runs what was due since its last start, or never ran. Each of them once. */
  async catchUp(jobs: Job[], now = new Date()) {
    const last = new Map((await this.db.jobRun.findMany()).map(run => [run.name, run.startedAt]))
    for (const job of jobs) {
      const started = last.get(job.name)
      if (!started || new CronTime(job.cron, timezone).getNextDateFrom(started).toMillis() <= +now) void this.trigger(job)
    }
  }

  trigger(job: Job) {
    if (this.stopping || this.active.has(job.name)) return
    const execution = this.execute(job).finally(() => this.active.delete(job.name))
    this.active.set(job.name, execution)
    return execution
  }

  private async execute(job: Job) {
    try {
      const startedAt = new Date()
      const initial = { startedAt, finishedAt: null, result: 'running' }
      await retryWrite(() => this.db.jobRun.upsert({
        where: { name: job.name }, create: { name: job.name, ...initial }, update: initial,
      }))
      let result = 'ok'
      try {
        await job.run()
      } catch (error) {
        result = error instanceof ReminderFailures ? error.summary : 'failed'
      }
      await retryWrite(() => this.db.jobRun.update({
        where: { name: job.name }, data: { result, finishedAt: new Date() },
      }))
    } catch {
      console.error('Worker could not record a job run')
    }
  }

  async stop(timeoutMs = 25_000) {
    this.stopping = true
    for (const schedule of this.schedules) void schedule.stop()
    const timer = new AbortController()
    try {
      return await Promise.race([
        Promise.all(this.active.values()).then(() => true),
        delay(timeoutMs, false, { signal: timer.signal }),
      ])
    } finally {
      timer.abort()
    }
  }
}
