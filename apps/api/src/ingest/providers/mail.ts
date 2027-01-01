import type { Statement } from '../parser'
import { clean, readCmbMail } from '../parsers/cmb-mail'
import type { Mail } from './contract'
import { find, read } from './engine'
import { providers } from './index'

/** The rows and the text of a mail. Its markup is never run or shown. */
export function mailDoc(subject: string, html: string): Mail {
  const rows: string[][] = []
  const text: string[] = []
  // A table inside a cell has rows of its own.
  const open: { cells: string[]; cell?: string }[] = []
  for (const [, , closing, tag, raw] of html.matchAll(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<(\/?)([\w:-]+)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>|([^<]+)/gi)) {
    const row = open[open.length - 1]
    if (raw !== undefined) {
      if (clean(raw)) text.push(clean(raw))
      if (row?.cell !== undefined) row.cell += raw
      continue
    }
    switch (tag?.toLowerCase()) {
      case 'tr':
        if (!closing) open.push({ cells: [] })
        else if (row) {
          open.pop()
          if (row.cells.some(Boolean)) rows.push(row.cells)
        }
        break
      case 'td':
      case 'th':
        if (!row) break
        if (closing && row.cell !== undefined) row.cells.push(clean(row.cell))
        row.cell = closing ? undefined : ''
        break
    }
  }
  return { kind: 'mail', subject, text: text.join('\n'), rows }
}

/** The statement in a mail that a folder in providers knows. Any other mail is left to the importer of 招商银行. */
export function readMail(bytes: Buffer, budget: { remaining: number; entries: number }, list = providers, card?: string): Statement | undefined {
  if (!list.some(provider => provider.kind === 'mail')) return
  let mail: ReturnType<typeof readCmbMail>
  try {
    mail = readCmbMail(bytes, { ...budget })
  } catch {
    return
  }
  const doc = mailDoc(mail.subject, mail.html)
  const provider = find(doc, list)
  return provider && read(provider, doc, card)
}
