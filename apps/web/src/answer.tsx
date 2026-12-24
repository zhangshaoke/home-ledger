import type { ReactNode } from 'react'
import { Table } from './components'
import styles from './styles/ui.module.css'

/** Bold text only. An address could carry data out, so an image disappears and a link leaves its text. */
function inline(text: string): ReactNode[] {
  const plain = text.replace(/!\[[^\]]*\](?:\([^)]*\)?)?/g, '').replace(/\[([^\]]*)\]\([^)]*\)?/g, '$1').replace(/`+/g, '')
  return plain.split(/(\*\*(?=\S)(?:(?!\*\*).)*\S\*\*)/).map((part, i) => i % 2 ? <strong key={i}>{part.slice(2, -2)}</strong> : part)
}

const headingText = (line: string) => /^\s*(?:\*\*)?(?:#{1,6}\s+|#{2,6})(.*?)[\s#]*$/.exec(line)?.[1]!.replace(/\*\*/g, '')
const item = /^(\s*)(?:[-*•+]|(\d{1,3})[.)、])\s+(.*)$/
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
const isRow = (line: string | undefined) => line?.trim().startsWith('|') ?? false
const isRule = (line: string | undefined) => /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(line ?? '')

/** The answer as text with bold, lists and tables. Anything else, also HTML, stays visible as plain text. */
export function Answer({ text }: { text: string }) {
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!
    const key = i
    if (!line.trim() || /^\s*(?:```.*|-{3,}|\*{3,})\s*$/.test(line)) i++
    else if (isRow(line) && isRule(lines[i + 1])) {
      const labels = cells(line)
      const rows = []
      for (i += 2; isRow(lines[i]); i++) rows.push(cells(lines[i]!))
      blocks.push(<Table key={key} className={styles.answerTable} labels={labels.map(label => label.replace(/\*\*/g, ''))}>{rows.map((row, r) =>
        <tr key={r}>{labels.map((_, c) => <td key={c}>{inline(row[c] ?? '')}</td>)}</tr>)}</Table>)
    } else if (item.test(line)) {
      const items = []
      for (let match; (match = item.exec(lines[i] ?? '')); i++) items.push({ deep: match[1]!.length > 1, number: match[2], text: match[3]! })
      blocks.push(<ul key={key}>{items.map(({ deep, number, text }, n) => <li key={n} data-deep={deep || undefined}>
        <span>{number ? number + '.' : '·'}</span><span>{inline(headingText(text) ?? text)}</span></li>)}</ul>)
    } else {
      const heading = headingText(line)
      blocks.push(<p key={key}>{heading !== undefined ? <strong>{inline(heading)}</strong> : inline(line.replace(/^\s*>\s?/, ''))}</p>)
      i++
    }
  }
  return <div className={styles.answer}>{blocks}</div>
}
