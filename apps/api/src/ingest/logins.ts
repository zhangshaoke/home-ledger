import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { createHmac, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Coverage, InboxActionInput, InboxItem, InboxType, PersonId } from '@ledger/shared'
import { Prisma, type PrismaClient } from '../generated/client'
import { retryWrite } from '../database'
import { hiddenIds } from '../modules/hidden/hidden'
import type { EventPipeline, InboxContributor, TransactionViews } from '../ports'
import { digest, type ParsedFile } from './archive'
import type { parseInWorker } from './imports'
import { applyStatements, moveStatements } from './ledger'
import { isWallet, type Login, nextLogin } from './login-accounts'
import type { Statement } from './parser'
import type { Span } from './providers/overlap'
import { first as firstPerson, loginPeople, personNames, setLoginPerson } from './people'

type Tx = Prisma.TransactionClient
/**
 * login: '' waits for an answer, and is missing in files that no version with logins has looked at.
 * card: what the owner said about a file without a card number, '' while it waits. typed: digits that no card in the books has.
 */
export type StoredCoverage = Omit<Coverage, 'login'> & { login?: Login; markers?: string[]; provider?: string; spans?: Span[]; card?: string; typed?: string }
export const undecided = ''

/**
 * Markers stand for what a file prints about its owner and tell nothing without the key, which is not in the database or its backups:
 * <key>:s:<hash> for the account, which one person alone can have, and <key>:w:<hash> for a name, which can change or be shared.
 */
const isStrong = (marker: string) => marker.includes(':s:')
const strongOf = (markers: string[]) => markers.find(isStrong)
const weakOf = (markers: string[]) => markers.find(marker => !isStrong(marker))

export class MarkerKey {
  private key?: Buffer
  private readonly path: string
  constructor(dataDir: string) { this.path = join(dataDir, 'secrets/logins.key') }

  /** Reads the key. The first call for a set of books makes it. */
  async load() {
    if (this.key) return
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    await chmod(dirname(this.path), 0o700)
    await writeFile(this.path, randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    })
    const text = (await readFile(this.path, 'utf8')).trim()
    if (!/^[a-f0-9]{64}$/.test(text)) throw new Error('The key file for the owners of statements is damaged')
    this.key = Buffer.from(text, 'hex')
  }

  get prefix() { return digest(this.key!).slice(0, 8) + ':' }

  /** Takes the owner out of a statement that was just read. Nothing after this can see who it was. */
  take(statement: Statement) {
    const { holder: { account, name } = {}, source } = statement
    delete statement.holder
    const mark = (kind: 's' | 'w', value: string) =>
      `${this.prefix}${kind}:${createHmac('sha256', this.key!).update(JSON.stringify([source, kind, value.normalize('NFKC').toLowerCase()])).digest('hex')}`
    const masked = account?.includes('*')
    return [...(account && !masked ? [mark('s', account)] : []), ...(name || masked ? [mark('w', name && !name.includes('*') ? name : JSON.stringify([name, account]))] : [])]
  }
}

type WalletFile = {
  batchId: string; filename: string; createdAt: Date; hash: string; source: 'wechat' | 'alipay'; parsed: number
  login: Login | undefined; markers: string[]
  /** not in the books yet */
  waiting?: ParsedFile
}

async function walletFiles(tx: Tx) {
  const batches = await tx.importBatch.findMany({
    where: { status: { in: ['completed', 'waiting_login'] }, OR: [{ coverage: { contains: '"source":"alipay"' } }, { coverage: { contains: '"source":"wechat"' } }] },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return batches.flatMap(batch => {
    const waiting = new Map((JSON.parse(batch.waiting ?? '[]') as ParsedFile[]).map(file => [file.hash, file]))
    return (JSON.parse(batch.coverage!) as StoredCoverage[]).flatMap(({ hash, source, login, parsed, markers = [] }): WalletFile[] => isWallet(source)
      ? [{ batchId: batch.id, filename: batch.filename, createdAt: batch.createdAt, hash, source, parsed, login, markers, waiting: waiting.get(hash) }] : [])
  })
}

/** Writes what is known about these files back to their imports. An import without open files is complete. */
async function save(tx: Tx, files: WalletFile[]) {
  for (const batchId of new Set(files.map(file => file.batchId))) {
    const own = new Map(files.filter(file => file.batchId === batchId).map(file => [file.hash, file]))
    const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } })
    const coverage = (JSON.parse(batch.coverage!) as StoredCoverage[]).map(item => {
      const file = own.get(item.hash)
      return file ? { ...item, login: file.login, markers: file.markers } : item
    })
    const waiting = (JSON.parse(batch.waiting ?? '[]') as ParsedFile[]).filter(file => own.get(file.hash)?.waiting ?? !own.has(file.hash))
    await tx.importBatch.update({ where: { id: batchId }, data: { coverage: JSON.stringify(coverage),
      ...(batch.status === 'waiting_login' && { waiting: waiting.length ? JSON.stringify(waiting) : null, ...(!waiting.length && { status: 'completed', completedAt: new Date() }) }) } })
  }
}

type Rows = Map<string, string>
async function rowsOf(tx: Tx, { hash, source, waiting }: WalletFile): Promise<Rows> {
  if (waiting) return new Map(waiting.statement.rows.flatMap(row => row.providerId ? [[row.providerId, JSON.stringify(row)] as const] : []))
  const stored = await tx.$queryRaw<{ id: string; payload: string }[]>`
    SELECT r.providerId AS id, o.payload FROM observations o JOIN source_records r ON r.id = o.sourceRecordId
    WHERE o.statementHash = ${hash} AND r.source = ${source} AND r.providerId IS NOT NULL`
  return new Map(stored.map(item => [item.id, item.payload]))
}

/** The other files that print one of these rows with the same text. The two people of one transfer print different texts. */
async function filesWith(tx: Tx, source: string, rows: Rows) {
  const found = new Set<string>()
  const ids = [...rows.keys()]
  for (let i = 0; i < ids.length; i += 400) {
    for (const { id, statementHash, payload } of await tx.$queryRaw<{ id: string; statementHash: string; payload: string }[]>`
      SELECT r.providerId AS id, o.statementHash, o.payload FROM source_records r JOIN observations o ON o.sourceRecordId = r.id
      WHERE r.source = ${source} AND r.providerId IN (${Prisma.join(ids.slice(i, i + 400))})`) if (rows.get(id) === payload) found.add(statementHash)
  }
  return found
}

type Cluster = { files: WalletFile[]; related: Set<string>; markers: string[] }

/** Open files that are certainly of one person, whoever it is. */
async function clusters(tx: Tx, files: WalletFile[]) {
  const result: Cluster[] = []
  const texts = new Map<string, Cluster>()
  for (const file of files.filter(file => file.login === undecided)) {
    const rows = await rowsOf(tx, file)
    const related = await filesWith(tx, file.source, rows).then(found => found.add(file.hash))
    const strong = strongOf(file.markers)
    const weak = weakOf(file.markers)
    const lines = [...rows].map(([id, payload]) => `${file.source} ${id} ${payload}`)
    const same = new Set(result.filter(({ files: others, related: hashes, markers }) => others[0].source === file.source && (
      others.some(other => related.has(other.hash) || hashes.has(file.hash)) ||
      (strong && strongOf(markers) ? markers.includes(strong) : weak !== undefined && markers.includes(weak)))))
    for (const line of lines) if (texts.has(line)) same.add(texts.get(line)!)
    const merged: Cluster = { files: [...[...same].flatMap(item => item.files), file], related: new Set([...[...same].flatMap(item => [...item.related]), ...related]),
      markers: [...new Set([...[...same].flatMap(item => item.markers), ...file.markers])] }
    for (const [line, cluster] of texts) if (same.has(cluster)) texts.set(line, merged)
    for (const line of lines) texts.set(line, merged)
    const at = result.findIndex(item => same.has(item))
    if (at < 0) result.push(merged)
    else result.splice(0, result.length, ...result.flatMap((item, i) => i === at ? [merged] : same.has(item) ? [] : [item]))
  }
  return result
}

/** Whose files these are, or undefined when only the owner can say. */
async function resolve(tx: Tx, files: WalletFile[], { files: [{ source }], related, markers, files: own }: Cluster, readable: (file: WalletFile) => boolean): Promise<Login | undefined> {
  const known = await tx.loginMarker.findMany()
  const loginOf = new Map(known.map(item => [item.marker, item.login]))
  const strong = markers.filter(isStrong)
  const weak = markers.filter(marker => !isStrong(marker))
  const proven = new Set(strong.flatMap(marker => loginOf.get(marker) || []))
  if (!proven.size) for (const file of files) if (file.source === source && related.has(file.hash)) {
    if (file.login !== undecided) proven.add(file.login ?? source)
  }
  if (proven.size) return proven.size === 1 ? [...proven][0] : undefined
  const logins = loginsOf(files, source, known)
  if (!logins.size) return nextLogin(source, [])
  const named = new Set(weak.flatMap(marker => loginOf.get(marker) ?? []))
  // An account that nobody had before is another person, unless it can be a new account of a known one. There are two people.
  if (strong.length) {
    const ownerOf = await loginPeople(tx)
    return !named.size && [...logins].every(login => ownerOf(login) === firstPerson && known.some(item => item.login === login && isStrong(item.marker))) ? nextLogin(source, logins) : undefined
  }
  if (weak.length) return named.size === 1 ? [...named][0] || undefined : undefined
  const stranger = files.some(file => file.source === source && file.login === undecided && file.markers.length)
  return own.every(readable) && logins.size === 1 && !stranger ? [...logins][0] : undefined
}

const loginsOf = (files: WalletFile[], source: string, known: { login: string }[]) =>
  new Set([...files.flatMap(file => file.source === source && file.login !== undecided ? file.login ?? source : []), ...known.flatMap(item => item.login.startsWith(source) ? item.login : [])])

async function learn(tx: Tx, login: Login, markers: string[]) {
  for (const marker of markers) {
    const known = await tx.loginMarker.findUnique({ where: { marker } })
    if (!known) await tx.loginMarker.create({ data: { marker, login } })
    // One name for two logins says nothing.
    else if (known.login !== login && !isStrong(marker)) await tx.loginMarker.update({ where: { marker }, data: { login: '' } })
  }
}

/** Books the open files for a login. Returns the changed transactions. */
async function assign(tx: Tx, login: Login, own: WalletFile[]) {
  const [{ source }] = own
  const changed: string[] = []
  const stored = own.filter(file => !file.waiting)
  // Rows whose person was not known are kept with the first login until then.
  if (login !== source && stored.length) changed.push(...await moveStatements(tx, source, source, login, stored.map(file => file.hash)))
  for (const batchId of new Set(own.flatMap(file => file.waiting ? file.batchId : []))) {
    changed.push(...await applyStatements(tx, batchId, own.flatMap(file => file.batchId === batchId && file.waiting ? file.waiting : []), login))
  }
  for (const file of own) {
    file.login = login
    file.waiting = undefined
    await learn(tx, login, file.markers)
  }
  await save(tx, own)
  return changed
}

/** Finds the login of every open file that proves it. The answer for one file can decide others. */
export async function settleLogins(tx: Tx, readable: (file: { hash: string; waiting?: unknown }) => boolean = file => Boolean(file.waiting)) {
  const changed: string[] = []
  const files = await walletFiles(tx)
  for (let again = true; again;) {
    again = false
    for (const cluster of await clusters(tx, files)) {
      const login = await resolve(tx, files, cluster, readable)
      if (!login) continue
      changed.push(...await assign(tx, login, cluster.files))
      again = true
    }
  }
  return changed
}

/**
 * Finds out whose the stored files are. Versions without logins put every wallet file into one account.
 * Reads the originals first, because that takes longer than a transaction may. What it returns moves the rows in a transaction
 * and returns the changed ones.
 */
export async function splitLogins(db: PrismaClient, key: MarkerKey, read: (id: string) => Promise<Buffer>, parse: typeof parseInWorker): Promise<(tx: Tx) => Promise<string[]>> {
  const nothing = async () => []
  const all = await walletFiles(db)
  if (!all.length) return nothing
  await key.load()
  // Markers of a key that was lost with the rest of the data directory are made again.
  const stale = (file: WalletFile) => file.login === undefined || file.markers.some(marker => !marker.startsWith(key.prefix))
  const todo = [...new Set(all.filter(stale).map(file => file.batchId))]
  if (!todo.length) return nothing
  const markers = new Map<string, string[]>()
  const next = todo.values()
  await Promise.all([1, 2, 3].map(async () => {
    for (const batchId of next) {
      const { filename } = all.find(file => file.batchId === batchId)!
      const result = await read(batchId).then(bytes => parse(filename, bytes)).catch(() => undefined)
      if (result && 'files' in result) for (const { hash, statement } of result.files) markers.set(hash, key.take(statement))
    }
  }))
  return async tx => {
    const files = (await walletFiles(tx)).filter(stale)
    await tx.loginMarker.deleteMany({ where: { NOT: { marker: { startsWith: key.prefix } } } })
    for (const file of files) {
      file.markers = markers.get(file.hash) ?? []
      file.login ??= undecided
      if (file.login !== undecided) await learn(tx, file.login, file.markers)
    }
    await save(tx, files)
    return settleLogins(tx, file => Boolean(file.waiting) || markers.has(file.hash))
  }
}

/** The login of a person who had none when the question was shown. */
async function loginFor(tx: Tx, source: string, logins: Set<Login>, person: PersonId) {
  const ownerOf = await loginPeople(tx)
  const known = [...logins].find(login => ownerOf(login) === person)
  if (known) return known
  const login = nextLogin(source, logins)
  if (ownerOf(login) !== person) await setLoginPerson(tx, login, person)
  return login
}

const questionId = ({ files }: Cluster) => `login:${files[0].batchId}:${files[0].hash}`
const sourceName = { alipay: '支付宝', wechat: '微信' }
const isMarked = ({ markers }: Cluster) => markers.length > 0

/** Asks whose a file is when it does not say so. */
export class LoginInbox implements InboxContributor {
  readonly types: InboxType[] = ['login']

  constructor(private readonly db: PrismaClient, private readonly pipeline: EventPipeline, private readonly views: TransactionViews) {}

  async list(): Promise<InboxItem[]> {
    const { questions, people, ownerOf, logins, samples } = await this.db.$transaction(async tx => {
      const files = await walletFiles(tx)
      const questions = await clusters(tx, files)
      const [people, ownerOf] = await Promise.all([personNames(tx), loginPeople(tx)])
      if (!questions.length) return { questions: [], people, ownerOf, logins: [], samples: new Map<Cluster, string[]>() }
      const known = await tx.loginMarker.findMany()
      const logins = (['alipay', 'wechat'] as const).flatMap(source => [...loginsOf(files, source, known)])
      const hidden = await hiddenIds(tx)
      const samples = new Map<Cluster, string[]>()
      for (const cluster of questions) {
        const rows = await tx.transaction.findMany({ where: { mergedIntoId: null, sourceRecord: { observations: { some: { statementHash: { in: cluster.files.flatMap(file => file.waiting ? [] : file.hash) } } } } },
          orderBy: [{ amountCents: 'desc' }, { id: 'asc' }], take: 50, select: { id: true } })
        samples.set(cluster, rows.map(row => row.id).filter(id => !hidden.has(id)).slice(0, 3))
      }
      return { questions, people, ownerOf, logins, samples }
    }, { timeout: 30_000 })
    const views = new Map((await this.views.byIds([...samples.values()].flat())).map(view => [view.id, view]))
    return questions.map(question => {
      const [first, ...more] = question.files
      const { source } = first
      const others = questions.filter(item => item.files[0].source === source && !isMarked(item))
      const action = (id: string, label: string) => ({ id, label, input: 'none' as const, suggestion: null })
      // The answer is a person. The number only shows when the owner gave two logins to one of them.
      const answers = [...people].flatMap(([person, name]): { person: number; login?: Login; name: string }[] => {
        const own = logins.filter(login => login.startsWith(source) && ownerOf(login) === person)
        return own.length ? own.map((login, i) => ({ person, login, name: i ? `${name}（第 ${i + 1} 个${sourceName[source]}）` : name })) : [{ person, name }]
      })
      return {
        id: questionId(question), type: 'login' as const, title: `这份${sourceName[source]}账单是谁的？`,
        detail: `${first.filename}${more.length ? ` 等 ${more.length + 1} 份` : ''} · ${question.files.reduce((sum, file) => sum + file.parsed, 0)} 笔`,
        month: null, createdAt: first.createdAt.toISOString(), transactions: samples.get(question)!.flatMap(id => views.get(id) ?? []),
        batchId: first.batchId, accountId: null, actions: [
          ...answers.map(({ login, person, name }) => action(login ? `login:${login}` : `login:new:${person}`, name)),
          ...(others.length > 1 && !isMarked(question) ? answers.flatMap(({ login, name }) => login ? action(`rest:${login}`, `剩下 ${others.length} 组都是「${name}」的`) : []) : []),
        ],
      }
    })
  }

  async act(id: string, { action }: InboxActionInput) {
    const [, kind, chosen, person] = /^(?:(login|rest):((?:alipay|wechat)(?::\d+)?)|login:new:([12]))$/.exec(action) ?? []
    if (!kind && !person) throw new BadRequestException('Invalid login action')
    await retryWrite(() => this.db.$transaction(async tx => {
      const files = await walletFiles(tx)
      const questions = await clusters(tx, files)
      const question = questions.find(item => questionId(item) === id)
      if (!question) {
        if (!id.startsWith('login:')) throw new NotFoundException()
        throw new ConflictException('This file already has an owner')
      }
      const { source } = question.files[0]
      const logins = loginsOf(files, source, await tx.loginMarker.findMany())
      if (chosen && !logins.has(chosen)) throw new BadRequestException('Unknown login')
      const login = chosen ?? await loginFor(tx, source, logins, Number(person) as PersonId)
      const chosenFiles = kind === 'rest' ? questions.filter(item => item.files[0].source === source && !isMarked(item)).flatMap(item => item.files) : question.files
      if (!chosenFiles.length) throw new BadRequestException('Invalid login action')
      await this.pipeline.run(tx, [...await assign(tx, login, chosenFiles), ...await settleLogins(tx)])
    }, { timeout: 60_000 }))
  }
}
