import { IntakeError, PasswordRequired } from '../parser'

const pageLimit = 500
export const damaged = 'PDF 文件损坏或无法读取。'
const unlockedUnreadable = '密码正确，PDF 已打开，但暂不支持这种版式，无法读取其中的内容。'

export type Item = { text: string; x: number; y: number; width: number }

// Embedded fonts can report common characters as radicals or compatibility ideographs, such as ⾏ for 行.
const ideographs = (text: string) => text.replace(/[\u2e80-\u2fdf\uf900-\ufaff]/g, c => c.normalize('NFKC'))

/** A sorted copy: lines from top to bottom, and each line from left to right. */
export const inOrder = (items: Item[]) => [...items].sort((a, b) => Math.abs(a.y - b.y) > 1 ? b.y - a.y : a.x - b.x)

// A renderer can cut one word into several pieces that touch. Columns are always further apart.
export function joinTouching(items: Item[]) {
  const runs: Item[] = []
  for (const item of inOrder(items)) {
    const last = runs[runs.length - 1]
    const gap = last && item.x - (last.x + last.width)
    if (last && Math.abs(last.y - item.y) <= 1 && gap > -1 && gap < 0.8) {
      last.text += item.text
      last.width = item.x + item.width - last.x
    } else runs.push({ ...item })
  }
  return runs.map(item => ({ ...item, text: item.text.trim() })).filter(item => item.text)
}

async function open(bytes: Buffer, password?: string, lenient = false) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // Text and lines only: nothing is rendered, fetched or evaluated.
  return getDocument({
    data: Uint8Array.from(bytes), verbosity: 0, stopAtErrors: !lenient, disableFontFace: true, useSystemFonts: false,
    useWorkerFetch: false, useWasm: false, enableXfa: false, password, disableAutoFetch: true, disableStream: true, maxImageSize: 0,
  })
}

async function readPages(bytes: Buffer, password?: string) {
  const task = await open(bytes, password)
  let opened = false
  try {
    const document = await task.promise
    opened = true
    if (document.numPages > pageLimit) throw new IntakeError('Statement page limit exceeded')
    const pages: Item[][] = []
    for (let number = 1; number <= document.numPages; number++) {
      const content = await (await document.getPage(number)).getTextContent()
      pages.push(content.items.flatMap(item => 'str' in item && item.str.trim()
        ? [{ text: ideographs(item.str), x: item.transform[4] as number, y: item.transform[5] as number, width: item.width }] : []))
    }
    return pages
  } catch (error) {
    if (error instanceof IntakeError) throw error
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new PasswordRequired()
    }
    throw new IntakeError(opened && password ? unlockedUnreadable : damaged)
  } finally {
    await task.destroy()
  }
}

export type Segment = { x: number; y: number; width: number }

// The numbers that follow each kind of path step: move, line, cubic curve, quadratic curve, close.
const stepSizes = [2, 2, 6, 4, 0]

/** The flat lines drawn on every page, as thin rectangles or strokes. The text has been read before, so an unreadable image is skipped. */
export async function readLines(bytes: Buffer, password?: string) {
  const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = await open(bytes, password, true)
  try {
    const document = await task.promise
    const pages: Segment[][] = []
    for (let number = 1; number <= document.numPages; number++) {
      const { fnArray, argsArray } = await (await document.getPage(number)).getOperatorList()
      const lines: Segment[] = []
      const saved: number[][] = []
      let matrix = [1, 0, 0, 1, 0, 0]
      const transform = ([a, b, c, d, e, f]: number[]) => {
        const [A, B, C, D, E, F] = matrix
        matrix = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F]
      }
      const add = (points: number[][]) => {
        if (points.length < 2) return
        const placed = points.map(([x, y]) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]])
        const [xs, ys] = [placed.map(point => point[0]), placed.map(point => point[1])]
        const [left, bottom] = [Math.min(...xs), Math.min(...ys)]
        const width = Math.max(...xs) - left
        if (width > 5 && Math.max(...ys) - bottom < 2) lines.push({ x: left, y: bottom, width })
      }
      for (const [i, op] of fnArray.entries()) {
        const args = argsArray[i]
        if (op === OPS.save) saved.push(matrix)
        else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = saved.pop() ?? matrix
        else if (op === OPS.transform) transform(args)
        else if (op === OPS.paintFormXObjectBegin) {
          saved.push(matrix)
          if (args[0]) transform(args[0])
        } else if (op === OPS.constructPath && args[0] !== OPS.endPath && args[1][0]) {
          const path = args[1][0] as Float32Array
          let points: number[][] = []
          for (let at = 0; at < path.length;) {
            const step = path[at]
            const size = stepSizes[step]
            if (step === 0) {
              add(points)
              points = []
            }
            if (size) points.push([path[at + size - 1], path[at + size]])
            at += size + 1
          }
          add(points)
        }
      }
      pages.push(lines)
    }
    return pages
  } catch {
    throw new IntakeError(damaged)
  } finally {
    await task.destroy()
  }
}

export const compact = (text: string) => text.replace(/\s/g, '')
export const lineAt = (items: Item[], y: number) =>
  compact(items.filter(item => Math.abs(item.y - y) <= 3).sort((a, b) => a.x - b.x).map(item => item.text).join(''))

export function labelled(items: Item[], label: RegExp) {
  for (const item of items) {
    const match = label.exec(lineAt(items, item.y))
    if (match) return match[1]
  }
  return undefined
}

// A wrapped cell is read top to bottom. Chinese text breaks anywhere, Latin text at spaces.
export function cell(items: Item[]) {
  return [...items].sort((a, b) => Math.abs(a.y - b.y) > 2 ? b.y - a.y : a.x - b.x)
    .reduce((text, { text: next }) => text + (/[A-Za-z0-9,.*]$/.test(text) && /^[A-Za-z0-9*]/.test(next) ? ' ' : '') + next, '')
}

// The first try is without the password: a PDF that only restricts printing or copying opens by itself, also inside a protected ZIP.
export async function openPages(bytes: Buffer, password?: string) {
  try {
    return { pages: await readPages(bytes), unlocked: false }
  } catch (error) {
    if (!password || !(error instanceof PasswordRequired)) throw error
    return { pages: await readPages(bytes, password), unlocked: true }
  }
}

