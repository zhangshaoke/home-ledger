// Encrypts invented PDFs the way the standard security handler of ISO 32000 describes it.
import { createCipheriv, createHash, randomBytes } from 'node:crypto'

export type Scheme = 'rc4-40' | 'rc4-128' | 'aes-128' | 'aes-256-r5' | 'aes-256-r6'
export interface Protection { scheme: Scheme; user: string; owner?: string }
export type Seal = (object: number, bytes: Buffer) => Buffer

const padding = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')
const permissions = -3904
const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest()
const padded = (password: string) => Buffer.concat([Buffer.from(password, 'latin1'), padding]).subarray(0, 32)
const littleEndian = (value: number, size: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeInt32LE(value)
  return bytes.subarray(0, size)
}

function rc4(key: Buffer, data: Buffer) {
  const s = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
  }
  let i = 0
  let j = 0
  return Buffer.from(data.map(byte => {
    i = (i + 1) & 255
    j = (j + s[i]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
    return byte ^ s[(s[i] + s[j]) & 255]
  }))
}

function aes(mode: string, key: Buffer, iv: Buffer | null, data: Buffer, pad = false) {
  const cipher = createCipheriv(mode, key, iv).setAutoPadding(pad)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

/** RC4 and AES-128: revisions 2 to 4. */
function legacy({ scheme, user, owner = user }: Protection, id: Buffer) {
  const revision = scheme === 'rc4-40' ? 2 : scheme === 'rc4-128' ? 3 : 4
  const length = revision === 2 ? 5 : 16
  const rounds = (key: Buffer, data: Buffer) => {
    for (let i = 0; i < (revision === 2 ? 1 : 20); i++) data = rc4(Buffer.from(key.map(byte => byte ^ i)), data)
    return data
  }
  const repeat = (hash: Buffer) => {
    for (let i = 0; revision > 2 && i < 50; i++) hash = md5(hash.subarray(0, length))
    return hash.subarray(0, length)
  }
  const O = rounds(repeat(md5(padded(owner))), padded(user))
  const key = repeat(md5(padded(user), O, littleEndian(permissions, 4), id))
  const U = revision === 2 ? rc4(key, padding) : Buffer.concat([rounds(key, md5(padding, id)), Buffer.alloc(16)])
  const objectKey = (object: number) => md5(key, littleEndian(object, 3), Buffer.alloc(2),
    Buffer.from(revision === 4 ? 'sAlT' : '')).subarray(0, Math.min(length + 5, 16))
  const seal: Seal = (object, bytes) => {
    if (revision < 4) return rc4(objectKey(object), bytes)
    const iv = randomBytes(16)
    return Buffer.concat([iv, aes('aes-128-cbc', objectKey(object), iv, bytes, true)])
  }
  const version = revision === 4 ? '/V 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF'
    : `/V ${revision - 1} /Length ${length * 8}`
  return { seal, entries: `${version} /R ${revision} /O <${O.toString('hex')}> /U <${U.toString('hex')}>` }
}

/** AES-256: the hash is one SHA-256 in revision 5 and algorithm 2.B in revision 6. */
function modern({ scheme, user, owner = user }: Protection) {
  const revision = scheme === 'aes-256-r5' ? 5 : 6
  const hash = (password: Buffer, salt: Buffer, extra: Buffer = Buffer.alloc(0)) => {
    let k = createHash('sha256').update(Buffer.concat([password, salt, extra])).digest()
    if (revision === 5) return k
    for (let round = 0, last = 0; round < 64 || last > round - 32; round++) {
      const block = Buffer.concat(Array.from({ length: 64 }, () => Buffer.concat([password, k, extra])))
      const e = aes('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32), block)
      const kind = ['sha256', 'sha384', 'sha512'][e.subarray(0, 16).reduce((sum, byte) => sum + byte, 0) % 3]
      k = createHash(kind).update(e).digest()
      last = e[e.length - 1]
    }
    return k.subarray(0, 32)
  }
  const key = randomBytes(32)
  const entry = (password: string, extra?: Buffer) => {
    const [check, salt, secret] = [randomBytes(8), randomBytes(8), Buffer.from(password)]
    return [Buffer.concat([hash(secret, check, extra), check, salt]), aes('aes-256-cbc', hash(secret, salt, extra), Buffer.alloc(16), key)]
  }
  const [U, UE] = entry(user)
  const [O, OE] = entry(owner, U)
  const perms = aes('aes-256-ecb', key, null, Buffer.concat([littleEndian(permissions, 4), Buffer.alloc(4, 255), Buffer.from('Tadb'), randomBytes(4)]))
  const seal: Seal = (_, bytes) => {
    const iv = randomBytes(16)
    return Buffer.concat([iv, aes('aes-256-cbc', key, iv, bytes, true)])
  }
  const hex = Object.entries({ O, U, OE, UE, Perms: perms }).map(([name, value]) => `/${name} <${value.toString('hex')}>`).join(' ')
  return { seal, entries: `/V 5 /R ${revision} /Length 256 /CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF ${hex}` }
}

export function protect(protection: Protection) {
  const id = randomBytes(16)
  const { seal, entries } = protection.scheme.startsWith('aes-256') ? modern(protection) : legacy(protection, id)
  return { seal, dictionary: `<< /Filter /Standard ${entries} /P ${permissions} >>`, id: id.toString('hex') }
}
