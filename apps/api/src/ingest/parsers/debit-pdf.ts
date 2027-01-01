import { IntakeError, type Statement } from '../parser'
import { find, findStored, read, readStored } from '../providers/engine'
import { productName, providers, stored } from '../providers/index'
import { damaged, openPages, readLines } from './pdf'

const names = [...new Set([...stored.filter(item => item.kind === 'pages').map(item => item.name), ...providers.filter(item => item.kind === 'pages').map(productName)])]
const supported = `目前 PDF 支持${names.slice(0, -1).join('、')}和${names.at(-1)}流水。`
const foreign = `暂不支持这种 PDF。${supported}`
const unlockedForeign = `密码正确，PDF 已打开，但暂不支持这家银行的版式。${supported}`

export async function parseDebitPdf(bytes: Buffer, password?: string, card?: string): Promise<Statement> {
  if (bytes.subarray(0, 1024).indexOf('%PDF-') < 0) throw new IntakeError(damaged)
  const { pages, unlocked } = await openPages(bytes, password)
  const lines = () => readLines(bytes, unlocked ? password : undefined)
  // The older ones come first here, because one of them needs no second look at the file.
  const file = { kind: 'pages' as const, pages, lines }
  const known = findStored(file)
  if (known) return readStored(known, file)
  if (providers.some(provider => provider.kind === 'pages')) {
    const drawn = await lines()
    const doc = { kind: 'pages' as const, pages: pages.map((items, i) => ({ items, lines: drawn[i] })) }
    const provider = find(doc)
    if (provider) return read(provider, doc, card)
  }
  throw new IntakeError(unlocked ? unlockedForeign : foreign)
}
