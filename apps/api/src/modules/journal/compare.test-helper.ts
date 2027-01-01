import type { PrismaClient } from '../../generated/client'
import { compare, readBooks } from './compare'

/** For the end of a test: whatever it did to the books, the journal says what the page says. */
export async function expectSameBooks(db: PrismaClient, except: string[] = []) {
  const name = expect.getState().currentTestName ?? ''
  if (except.includes(name)) return
  expect((await compare(await readBooks(db))).examples).toEqual([])
}
