import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import type { ImportBatch, Prisma, PrismaClient } from '../generated/client'
import { retryWrite } from '../database'
import { replaceFile, syncPath } from '../files'
import { type Cards, compressedLimit, digest, parseTimeoutMs, type LockedPdf, type ParsedFile } from './archive'
import type { Coverage, Replacement } from '@ledger/shared'
import type { EventPipeline, Intake } from '../ports'
import { applyBanks } from './ledger'
import type { BillRow } from './parser'
import { needsCard, storedSpans } from './providers/engine'
import { type BankSource, dailyMail, dailyPrefix, isShop, providerById, sourceName, storedFormat } from './providers/index'
import type { Earlier } from './providers/overlap'
import { isWallet } from './login-accounts'
import { loginPeople, shownPeople } from './people'
import { MarkerKey, settleLogins, splitLogins, type StoredCoverage, undecided } from './logins'
import { withImportLock } from './mailbox-import-lock'
import { planReplacement, replaceFormat } from './replace'

type ParseResult = { files: ParsedFile[]; locked?: LockedPdf[] } | { error: string; passwordRequired: boolean }

export function parseInWorker(filename: string, bytes: Buffer, password?: string, cards?: Cards): Promise<ParseResult> {
  return new Promise(resolve => {
    const worker = new Worker(join(__dirname, 'parse-worker.js'), {
      workerData: { filename, bytes, password, cards },
      resourceLimits: { maxOldGenerationSizeMb: 192 },
    })
    const finish = (result: ParseResult) => {
      clearTimeout(timer)
      void worker.terminate()
      resolve(result)
    }
    const timer = setTimeout(() => finish({ error: 'Statement parse time limit exceeded', passwordRequired: false }), parseTimeoutMs)
    worker.once('message', finish)
    worker.once('error', () => finish({ error: 'Statement processing failed or exceeded memory limit', passwordRequired: false }))
    worker.once('exit', () => finish({ error: 'Statement processing stopped', passwordRequired: false }))
  })
}

const cleanName = (name: string) => basename(name.replaceAll('\\', '/')).replace(/\p{Cc}/gu, '').slice(-240)
/** A mail without a payment, or one that could not be read, has no day but the name the mailbox gives it. */
const dailyMails = { OR: [{ day: { not: null } }, { filename: dailyMail.file }] }
const lockedSource = 'locked_pdf'

const coverageOf = ({ coverage }: Pick<ImportBatch, 'coverage'>) => JSON.parse(coverage ?? '[]') as StoredCoverage[]
/** Without the read rows of a waiting file and the markers of its owner. nameOf says whose a login is, once there are two people. */
const publicBatch = ({ id, filename, status, createdAt, completedAt, error, day, coverage }: ImportBatch, nameOf: (login: string) => string | undefined) => ({
  id, filename, status, createdAt, completedAt, error, day,
  coverage: coverageOf({ coverage }).map((item): Coverage => {
    const person = item.login === undecided ? null : item.login && nameOf(item.login)
    const { hash, source, parsed, skipped, rejected, headerTotal, coverageNote, owed, provider, overlap } = item
    const format = providerById(provider)
    const name = sourceName(source)
    return { hash, source, parsed, skipped, rejected, headerTotal, coverageNote, ...(name && { name }), ...(owed && { owed }), ...(person !== undefined && { person }),
      ...(format && { unconfirmed: !format.confirmed, unproven: !format.proves.length }), ...(overlap && { overlap }) }
  }),
})
/** What the files of the same banks in the books already cover. */
async function coveredDays(tx: Prisma.TransactionClient, files: ParsedFile[]): Promise<Earlier[]> {
  const providers = files.flatMap(({ statement }) => statement.provider ?? [])
  const batches = await tx.importBatch.findMany({ where: { status: { in: ['completed', 'waiting_login'] }, coverage: { contains: '"spans":' } }, select: { coverage: true } })
  const known: (Earlier & { hash: string })[] = batches.flatMap(coverageOf).flatMap(({ hash, source, provider, spans }) => provider && spans && providers.some(item => item.source === source) ? [{ hash, source, provider, spans }] : [])
  const others = new Set(providers.flatMap(({ id, source }) => id === storedFormat(source) || isShop(source) ? [] : [source]))
  for (const source of others) known.push(...await storedBefore(tx, source, new Set(known.map(item => item.hash))))
  return known
}
/** The same for files from before there were folders, by their stored rows. */
async function storedBefore(tx: Prisma.TransactionClient, source: BankSource, known: Set<string>): Promise<(Earlier & { hash: string })[]> {
  const provider = storedFormat(source)
  if (!provider) return []
  const rows = await tx.$queryRaw<{ hash: string; exportedAt: string | null; payload: string }[]>`
    SELECT o.statementHash AS hash, o.exportedAt, o.payload FROM observations o JOIN source_records r ON r.id = o.sourceRecordId
    WHERE r.source = ${source} AND substr(r.sourceAccount, 1, ${dailyPrefix.length}) <> ${dailyPrefix}`
  const files = new Map<string, { exportedAt: string | null; rows: BillRow[] }>()
  for (const { hash, exportedAt, payload } of rows) {
    if (known.has(hash)) continue
    const file = files.get(hash) ?? { exportedAt, rows: [] }
    files.set(hash, file)
    file.rows.push(JSON.parse(payload) as BillRow)
  }
  return [...files].map(([hash, file]) => ({ hash, source, provider, spans: storedSpans(source, file.rows, file.exportedAt) }))
}

type PublicBatch = ReturnType<typeof publicBatch>

export class Imports implements Intake {
  private readonly originals: string
  private readonly markers: MarkerKey

  constructor(private readonly db: PrismaClient, dataDir: string, private readonly parse = parseInWorker, private readonly pipeline?: EventPipeline,
    private readonly imported?: () => void) {
    this.originals = join(dataDir, 'originals')
    this.markers = new MarkerKey(dataDir)
  }

  private async publish(batches: ImportBatch[]) {
    const [people, ownerOf] = await Promise.all([shownPeople(this.db), loginPeople(this.db)])
    return batches.map(batch => publicBatch(batch, login => people.get(ownerOf(login))))
  }

  private async publishOne(batch: ImportBatch) {
    return (await this.publish([batch]))[0]
  }

  /** The step that gives every person's stored files their own accounts. The caller holds the import lock. */
  splitLogins() {
    return splitLogins(this.db, this.markers, id => readFile(join(this.originals, id)), this.parse)
  }

  async list(page: number) {
    return this.publish(await this.db.importBatch.findMany({ where: { NOT: dailyMails }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 100, take: 100 }))
  }

  /** The daily card mails, so that many of them do not hide the other imports. */
  async daily(): Promise<{ name: string; total: number; failed: number; batches: PublicBatch[] }> {
    const [total, failed, batches] = await Promise.all([
      this.db.importBatch.count({ where: dailyMails }),
      this.db.importBatch.count({ where: { AND: [dailyMails, { status: { not: 'completed' } }] } }),
      this.db.importBatch.findMany({ where: dailyMails, orderBy: [{ day: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }, { id: 'desc' }], take: 100 }),
    ])
    return { name: dailyMail.name, total, failed, batches: await this.publish(batches) }
  }

  async upload(name: string, bytes: Buffer) {
    const filename = cleanName(name)
    if (!/\.(?:csv|xlsx?|eml|pdf|zip)$/i.test(filename)) throw new BadRequestException('Only CSV, XLSX, XLS, EML, PDF and ZIP are supported')
    if (!bytes.length || bytes.length > compressedLimit) throw new BadRequestException('Upload size limit exceeded')
    const id = digest(bytes)
    return this.exclusive(async () => {
      const existing = await this.db.importBatch.findUnique({ where: { id } })
      if (existing && !['pending', 'rejected'].includes(existing.status)) {
        // Uploading the archive again also retries the protected PDFs from it that were rejected.
        const locked = coverageOf(existing).filter(item => item.source === lockedSource).map(item => item.hash)
        if (locked.length) await retryWrite(() => this.db.importBatch.updateMany({
          where: { id: { in: locked }, status: 'rejected' }, data: { status: 'waiting_password', error: null },
        }))
        return this.publishOne(existing)
      }
      await this.keep(id, bytes)
      const batch = await retryWrite(() => this.db.importBatch.upsert({
        where: { id }, create: { id, filename, status: 'pending' }, update: { filename, status: 'pending', error: null },
      }))
      return this.process(batch, bytes)
    })
  }

  async receive(filename: string, bytes: Buffer) {
    const batch = await this.upload(filename, bytes)
    return { batchId: batch.id, status: batch.status }
  }

  async password(id: string, password: unknown) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new NotFoundException()
    if (typeof password !== 'string' || !password || password.length > 1024) throw new BadRequestException('Invalid password length')
    return this.exclusive(async () => {
      const batch = await this.db.importBatch.findUnique({ where: { id } })
      if (!batch) throw new NotFoundException()
      if (batch.status === 'completed') return this.publishOne(batch)
      if (batch.status !== 'waiting_password') throw new ConflictException('Batch is not waiting for a password')
      return this.process(batch, await readFile(join(this.originals, id)), password)
    })
  }

  /** Books a file after the owner said whose card each of its statements is. The caller holds the import lock. */
  async answered(batch: ImportBatch) {
    return this.process(batch, await readFile(join(this.originals, batch.id)))
  }

  /** What it would change to book the days of this file from it, and no longer from another format. */
  async replacement(id: string, hash: string): Promise<Replacement> {
    const file = await this.readAgain(id, hash)
    return this.db.$transaction(async tx => (await planReplacement(tx, file, await coveredDays(tx, [file]))).shown, { timeout: 30_000 })
  }

  async replace(id: string, hash: string, plan: unknown) {
    return this.exclusive(async () => {
      const file = await this.readAgain(id, hash)
      const done = await retryWrite(() => this.db.$transaction(async tx => {
        const earlier = await coveredDays(tx, [file])
        const now = await planReplacement(tx, file, earlier)
        if (now.shown.plan !== plan) throw new ConflictException('账本刚刚有变化，请重新看一遍再确认')
        const { changed, overlap, answered } = await replaceFormat(tx, id, file, now, earlier)
        // Read after it, because the other format can be in the same upload.
        const coverage = coverageOf(await tx.importBatch.findUniqueOrThrow({ where: { id } }))
        const item = coverage.find(item => item.hash === hash)!
        const unclear = Math.max(0, (item.overlap?.unclear ?? 0) - answered)
        if (overlap || unclear) item.overlap = { rows: 0, unmatched: 0, ...overlap, unclear }
        else delete item.overlap
        const batch = await tx.importBatch.update({ where: { id }, data: { coverage: JSON.stringify(coverage) } })
        await this.pipeline?.run(tx, changed)
        return batch
      }, { timeout: 30_000 }))
      this.imported?.()
      return this.publishOne(done)
    })
  }

  /** One statement of a finished import, from the stored original. */
  private async readAgain(id: string, hash: string) {
    const batch = /^[a-f0-9]{64}$/.test(id) && await this.db.importBatch.findUnique({ where: { id } })
    const coverage = batch ? coverageOf(batch) : []
    if (!batch || batch.status !== 'completed' || !coverage.some(item => item.hash === hash && item.overlap)) throw new NotFoundException()
    const cards = Object.fromEntries(coverage.flatMap(({ hash, card }) => card ? [[hash, card]] : []))
    const parsed = await this.parse(batch.filename, await readFile(join(this.originals, id)), undefined, cards)
    if ('error' in parsed) throw new ConflictException(parsed.passwordRequired ? '这份账单有打开密码，不能用它替换' : '这份账单现在读不出来，不能用它替换')
    const file = parsed.files.find(item => item.hash === hash)
    if (!file?.statement.provider) throw new NotFoundException()
    return file
  }

  exclusive<T>(process: () => Promise<T>) {
    return withImportLock(dirname(this.originals), process)
  }

  private async keep(id: string, bytes: Uint8Array) {
    const path = join(this.originals, id)
    await mkdir(this.originals, { recursive: true, mode: 0o700 })
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, bytes, { mode: 0o600, flag: 'wx', flush: true })
      await replaceFile(temp, path)
      await syncPath(this.originals)
    } finally {
      await rm(temp, { force: true })
    }
  }

  /** Nothing of the upload is booked before the owner has named every card. The original is read again then, so no row is kept here. */
  private async askForCards(batch: ImportBatch, files: ParsedFile[], cards: Cards) {
    const coverage = files.flatMap(({ hash, statement }): StoredCoverage[] => {
      const { source, parsed, skipped, rejected, headerTotal, coverageNote, provider } = statement
      const card = needsCard(statement) ? '' : cards[hash]
      return card === undefined ? [] : [{ hash, source, parsed, skipped, rejected, headerTotal, coverageNote, provider: provider!.id, spans: provider!.spans, card }]
    })
    return this.publishOne(await retryWrite(() => this.db.importBatch.update({
      where: { id: batch.id }, data: { status: 'waiting_card', error: null, coverage: JSON.stringify(coverage) },
    })))
  }

  private async process(batch: ImportBatch, bytes: Buffer, password?: string) {
    const cards = Object.fromEntries(coverageOf(batch).flatMap(({ hash, card }) => card ? [[hash, card]] : []))
    const parsed = await this.parse(batch.filename, bytes, password, cards)
    if ('error' in parsed) {
      const status = parsed.passwordRequired ? 'waiting_password' : 'rejected'
      const error = parsed.passwordRequired ? (!password ? null : /\.pdf$/i.test(batch.filename) ? 'Incorrect PDF password' : 'Incorrect archive password') : parsed.error
      const updated = await retryWrite(() => this.db.importBatch.update({ where: { id: batch.id }, data: { status, error } }))
      return this.publishOne(updated)
    }
    if (parsed.files.some(file => needsCard(file.statement))) return this.askForCards(batch, parsed.files, cards)
    await this.markers.load()
    const owners = new Map(parsed.files.map(({ hash, statement }) => [hash, this.markers.take(statement)]))
    // A PDF with its own password becomes a batch of its own, so the archive never needs to be opened again.
    const locked = parsed.locked ?? []
    for (const { hash, bytes } of locked) await this.keep(hash, bytes)
    const coverage: StoredCoverage[] = [
      ...parsed.files.map(({ hash, statement: { source, parsed, skipped, rejected, headerTotal, coverageNote, owed, provider } }) =>
        ({ hash, source, parsed, skipped, rejected, headerTotal, coverageNote, ...(owed && { owed }), ...(isWallet(source) && { login: undecided, markers: owners.get(hash) }),
          ...(provider && { provider: provider.id, spans: provider.spans }), ...(cards[hash] && { card: cards[hash] }) })),
      ...locked.map(({ hash }) =>
        ({ hash, source: lockedSource, parsed: 0, skipped: 0, rejected: 0, headerTotal: null, coverageNote: null } as const)),
    ]
    const day = parsed.files.length === 1 && !locked.length && /\.eml$/i.test(batch.filename) ? parsed.files[0].statement.day ?? null : null
    const done = await retryWrite(() => this.db.$transaction(async tx => {
      const fresh = await tx.importBatch.findUniqueOrThrow({ where: { id: batch.id } })
      if (fresh.status === 'completed') return fresh
      const wallets = parsed.files.filter(file => isWallet(file.statement.source))
      const banks = parsed.files.filter(file => !wallets.includes(file))
      const { changed, overlaps } = await applyBanks(tx, batch.id, banks, await coveredDays(tx, banks))
      for (const item of coverage) if (overlaps.has(item.hash)) item.overlap = overlaps.get(item.hash)
      const data = { error: null, coverage: JSON.stringify(coverage), day }
      if (wallets.length) {
        // The files wait until it is known whose they are, which most of them prove at once.
        await tx.importBatch.update({ where: { id: batch.id }, data: { ...data, status: 'waiting_login', waiting: JSON.stringify(wallets) } })
        changed.push(...await settleLogins(tx))
      } else await tx.importBatch.update({ where: { id: batch.id }, data: { ...data, status: 'completed', completedAt: new Date() } })
      await this.pipeline?.run(tx, changed)
      for (const { hash: id, name } of locked) {
        const known = await tx.importBatch.findUnique({ where: { id } })
        const waiting = { filename: cleanName(name), status: 'waiting_password', error: null }
        if (!known) await tx.importBatch.create({ data: { id, ...waiting } })
        else if (['pending', 'rejected'].includes(known.status)) await tx.importBatch.update({ where: { id }, data: waiting })
      }
      return tx.importBatch.findUniqueOrThrow({ where: { id: batch.id } })
    }, { timeout: 30_000 }))
    this.imported?.()
    return this.publishOne(done)
  }
}
