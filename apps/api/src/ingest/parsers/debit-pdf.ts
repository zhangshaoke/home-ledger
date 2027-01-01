import { IntakeError, type Statement } from '../parser'
import { find, read } from '../providers/engine'
import { providers } from '../providers/index'
import { isCgbDebit, parseCgbDebit } from './cgb-debit'
import { isCmbDebit, parseCmbDebit } from './cmb-debit'
import { damaged, openPages, readLines } from './pdf'

const supported = '目前 PDF 支持招行储蓄卡和广发储蓄卡流水。'
const foreign = `暂不支持这种 PDF。${supported}`
const unlockedForeign = `密码正确，PDF 已打开，但暂不支持这家银行的版式。${supported}`

export async function parseDebitPdf(bytes: Buffer, password?: string, card?: string): Promise<Statement> {
  if (bytes.subarray(0, 1024).indexOf('%PDF-') < 0) throw new IntakeError(damaged)
  const { pages, unlocked } = await openPages(bytes, password)
  const first = pages[0] ?? []
  if (isCmbDebit(first)) return parseCmbDebit(pages)
  if (isCgbDebit(first)) return parseCgbDebit(pages, await readLines(bytes, unlocked ? password : undefined))
  if (providers.some(provider => provider.kind === 'pages')) {
    const lines = await readLines(bytes, unlocked ? password : undefined)
    const doc = { kind: 'pages' as const, pages: pages.map((items, i) => ({ items, lines: lines[i] })) }
    const provider = find(doc)
    if (provider) return read(provider, doc, card)
  }
  throw new IntakeError(unlocked ? unlockedForeign : foreign)
}
