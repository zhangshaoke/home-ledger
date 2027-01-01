import type { PrismaClient } from '../../generated/client'
import { expectSameExport } from '../export/beancount.test-helper'
import { compare, readBooks } from './compare'

/** For the end of a test: whatever it did to the books, the journal and the export say what the page says. */
export async function expectSameBooks(db: PrismaClient, except: string[] = []) {
  const name = expect.getState().currentTestName ?? ''
  if (except.includes(name)) return
  const books = await readBooks(db)
  expect((await compare(books)).examples).toEqual([])
  expectSameExport(books)
}
