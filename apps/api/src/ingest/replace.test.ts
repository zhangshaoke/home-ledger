import { snapshotTime } from '../modules/metrics/ledger'
import { digest } from './archive'
import type { File } from './identity.test-helper'
import { cardRow, dailyMail, mail, section } from './parsers/cmb-credit.test-helper'
import { debitPdf } from './parsers/cmb-debit.test-helper'
import cib from './providers/cib-debit-xlsx/sample.test-helper'
import * as jd from './providers/jd-shop-csv/sample.test-helper'
import { csvBytes, yuan } from './providers/sample.test-helper'
import { after, before, bill, books, csv, debitCsv, mailRow, pdf, type Row, same } from './two-formats.test-helper'

describe('the days of one format from another one', () => {
  // All of one card, because the days of a file count for each card.
  const one = same.map(row => row.slice(0, 4) as Row)
  type Books = Awaited<ReturnType<typeof books>>
  const wechat = (rows: [time: string, name: string, cents: number, number: string][]): File => ['wechat.csv', csvBytes([['微信支付账单明细'], [`共${rows.length}笔记录`],
    ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'],
    ...rows.map(([time, name, cents, number]) => [time, '商户消费', name, name, '支出', yuan(cents), '招商银行信用卡(8848)', '支付成功', number, number, '/'])])]
  const find = async ({ db }: Books, date: string) => (await db.transaction.findMany({ where: { effectiveAt: { startsWith: date }, sourceRecord: { source: 'cmb_credit' } }, orderBy: { id: 'asc' } }))
  const formats = async ({ db }: Books) => {
    const rows = await db.observation.findMany({ where: { sourceRecord: { source: { startsWith: 'cmb' } } } })
    return rows.map(row => (JSON.parse(row.payload) as { origin?: { provider: string } }).origin?.provider ?? 'stored').sort()
  }
  /** Nothing may point to a row that went. */
  async function whole({ db }: Books) {
    expect(await db.$queryRaw`PRAGMA foreign_key_check`).toEqual([])
    const ids = new Set((await db.transaction.findMany({ select: { id: true } })).map(row => row.id))
    expect((await db.matchDecision.findMany()).filter(item => !ids.has(item.winnerId) || !ids.has(item.loserId))).toEqual([])
    expect((await db.ownerCorrection.findMany()).filter(item => !ids.has(item.eventId) || item.field === 'parent' && !ids.has(item.value))).toEqual([])
    expect((await db.transactionAnnotation.findMany()).filter(item => !ids.has(item.transactionId))).toEqual([])
    expect(await db.sourceRecord.count({ where: { transaction: null, confirmedById: null } })).toBe(0)
  }
  const note = (it: Books, id: string, data: object) => it.db.transactionAnnotation.create({ data: { transactionId: id, ...data } })

  test('what the owner said about the payments stays, in both directions', async () => {
    const it = await books()
    await it.upload(wechat([['2026-01-10 08:00:00', '示例停车', 1_000, '1002']]))
    await it.upload(bill(one))
    const [fuel, again] = await find(it, '2026-01-08')
    const [refund] = await find(it, '2026-01-13')
    await note(it, fuel.id, { userCategory: true, categoryId: 'transport-4', categoryEditedAt: new Date(), note: '示例备注', noteEditedAt: new Date() })
    await it.db.ownerCorrection.create({ data: { eventId: refund.id, field: 'parent', value: fuel.id } })
    await it.db.hiddenTransaction.create({ data: { transactionId: again.id, hiddenAt: new Date() } })
    // The first and the last day of a CSV can be incomplete, so they have to be outside of the bill.
    const file = csv([before, ...one, after])
    const ids = async () => (await it.db.transaction.findMany({ orderBy: { id: 'asc' }, select: { id: true, mergedIntoId: true, effectiveAt: true } }))
    await it.upload(file)
    const [all, rows] = [await it.payments(), await ids()]
    expect(rows.filter(row => row.mergedIntoId)).toHaveLength(1)

    expect(await it.replace(file)).toMatchObject({ kept: 6, added: 0, removed: [], hidden: 0, overlap: undefined })
    expect(await it.payments()).toEqual(all)
    expect(await ids()).toEqual(rows)
    expect(new Set(await formats(it))).toEqual(new Set(['cmb-credit-csv']))
    expect((await find(it, '2026-01-13'))[0].parentId).toBe(fuel.id)
    expect((await it.categories.byIds([fuel.id]))[0]).toMatchObject({ categoryId: 'transport-4', note: '示例备注' })
    await whole(it)

    expect(await it.replace(bill(one))).toMatchObject({ kept: 6, added: 0, removed: [], hidden: 0, overlap: undefined })
    expect(await it.payments()).toEqual(all)
    expect(await ids()).toEqual(rows)
    expect(new Set(await formats(it))).toEqual(new Set(['cmb-credit-csv', 'stored']))
    await whole(it)
  })

  test('what the other format alone has goes, and the page names what goes with it', async () => {
    const it = await books()
    const [gone, hidden, added]: Row[] = [['01/09', '01/10', '示例书店', 700], ['01/09', '01/10', '示例药店', 800], ['01/10', '01/11', '示例甲店', 900]]
    await it.upload(wechat([['2026-01-09 08:00:00', '示例书店', 700, '1001']]))
    await it.upload(bill([...one, gone, hidden]))
    const [a, b] = (await find(it, '2026-01-09')).sort((a, b) => Number(a.amountCents - b.amountCents))
    await note(it, a.id, { userCategory: true, categoryId: 'transport-4', categoryEditedAt: new Date(), note: '示例', noteEditedAt: new Date() })
    await it.db.matchDecision.updateMany({ data: { status: 'confirmed' } })
    const [refund] = await find(it, '2026-01-13')
    await it.db.ownerCorrection.create({ data: { eventId: refund.id, field: 'parent', value: a.id } })
    await it.db.ownerCorrection.create({ data: { eventId: a.id, field: 'state', value: 'posted' } })
    await it.db.hiddenTransaction.create({ data: { transactionId: b.id, hiddenAt: new Date() } })
    const file = csv([before, ...one, added, after])
    expect(await it.upload(file)).toMatchObject({ overlap: { rows: 7, unmatched: 1, unclear: 0 } })
    expect(await it.replace(file)).toMatchObject({
      kept: 6, added: 1, hidden: 1, overlap: undefined,
      removed: [{ date: '2026-01-09', name: '示例书店', cents: 700, currency: 'CNY', lost: ['分类', '备注', '合并', '账户或状态的更正', '关联的退款'] }],
    })
    await whole(it)
    // The payment of the wallet stands for itself again.
    expect((await it.payments()).filter(row => /01-(09|1[013])/.test(row))).toEqual(['2026-01-09 招商银行:8848 -700', '2026-01-10 招商银行:8848 -1000', '2026-01-10 招商银行:8848 -900', '2026-01-13 招商银行:8848 3000'])
    expect((await find(it, '2026-01-13'))[0]).toMatchObject({ parentId: null, reason: 'unlinked_refund' })
    // Back again: the hidden one is still hidden.
    expect(await it.replace(bill([...one, gone, hidden]))).toMatchObject({ kept: 6, added: 2, hidden: 0, removed: [{ name: '示例甲店', lost: [] }] })
    const [back] = (await find(it, '2026-01-09')).filter(row => row.amountCents === 800n)
    expect(await it.db.hiddenTransaction.count({ where: { transactionId: back.id, hiddenAt: { not: null } } })).toBe(1)
    await whole(it)
  })

  test('nothing happens when the books changed after the preview, or for a file that replaces nothing', async () => {
    const it = await books()
    await it.upload(bill([...one, ['01/09', '01/10', '示例书店', 700]]))
    await it.upload(csv(one))
    const before = [await it.payments(), await formats(it)]
    const [row] = await find(it, '2026-01-09')
    await expect(it.replace(csv(one), () => note(it, row.id, { note: '刚写的', noteEditedAt: new Date() }))).rejects.toThrow('账本刚刚有变化')
    expect([await it.payments(), await formats(it)]).toEqual(before)
    await expect(it.replace(bill([...one, ['01/09', '01/10', '示例书店', 700]]))).rejects.toThrow('Not Found')
    await expect(it.imports.replacement('../x', 'x')).rejects.toThrow('Not Found')
  })

  test('a repayment that prints a card in one format only is one payment, in both directions', async () => {
    const it = await books()
    const printed = (card: string) => one.map(([paid, posted, name, cents]): Row => [paid, posted, name, cents, cents < 0 ? card : '8848'])
    await it.upload(bill(printed('')))
    const file = csv([before, ...printed('8848'), after])
    await it.upload(file)
    const all = await it.payments()
    for (const next of [file, bill(printed('')), file]) {
      expect(await it.replace(next)).toMatchObject({ kept: 6, added: 0, removed: [], overlap: undefined })
      expect(await it.payments()).toEqual(all)
    }
    await whole(it)
  })

  test('the books are compared again after it, once its rows are in, and not when it is refused', async () => {
    const it = await books()
    await it.upload(bill([...one, ['01/09', '01/10', '示例书店', 700]]))
    const file = csv([before, ...one, after])
    await it.upload(file)
    it.changed.mockClear()
    const id = digest(file[1])
    await expect(it.imports.replace(id, id, 'an old plan')).rejects.toThrow('账本刚刚有变化')
    expect(it.changed).not.toHaveBeenCalled()
    // Seen from outside of the transaction, as the comparison does.
    let seen: Promise<string[]> | undefined
    it.changed.mockImplementation(() => { seen = formats(it) })
    await it.replace(file)
    expect(it.changed).toHaveBeenCalledTimes(1)
    expect(new Set(await seen)).toEqual(new Set(['cmb-credit-csv']))
  })

  test('a payment that the daily mail also has goes back to the daily mail', async () => {
    const it = await books()
    const extra: Row = ['01/09', '01/10', '示例书店', 700]
    await it.upload(['cmb-daily.eml', dailyMail('2026-01-09', [{ time: '10:11:12', amount: 'CNY 7.00', name: '示例书店' }])])
    await it.upload(['cmb-daily.eml', dailyMail('2026-01-05', [{ time: '09:00:00', amount: 'CNY 21.00', name: '示例奶茶' }])])
    await it.upload(bill([...one, extra]))
    const file = csv([before, ...one, after])
    await it.upload(file)
    const all = await it.payments()
    const [row] = await find(it, '2026-01-09')
    await note(it, row.id, { note: '示例', noteEditedAt: new Date() })
    expect(await it.replace(file)).toMatchObject({ kept: 7, added: 0, removed: [], hidden: 0 })
    expect(await it.payments()).toEqual(all)
    expect((await find(it, '2026-01-09'))[0].id).toBe(row.id)
    expect(await it.db.transaction.count({ where: { effectiveAt: '2026-01-05 09:00:00' } })).toBe(1)
    await whole(it)
  })

  test.each(['是同一笔，不再记', '是另一笔，记下来', undefined])('a row that was asked about is settled, answer: %s', async answer => {
    const it = await books()
    await it.upload(csv([before, ...one]))
    // The mail has another name on the last day of the CSV, and then a whole month behind it.
    const other: Row = ['01/13', '01/13', '示例换了名字', -3_000]
    const file = bill([['01/12', '01/12', '示例书店', 900], other, ['01/20', '01/21', '示例甲店', 500]])
    expect(await it.upload(file)).toMatchObject({ overlap: { unclear: 1 } })
    if (answer) {
      const question = (await it.inbox.list()).find(item => item.actions.some(action => action.label === answer))!
      await it.inbox.act(question.id, { action: question.actions.find(action => action.label === answer)!.id })
    }
    // Both print the card, so it is the whole day of the bill that settles it.
    expect(await it.replace(file)).toMatchObject({ once: answer === '是另一笔，记下来' ? [{ date: '2026-01-13', name: '示例换了名字', cents: 3_000, card: null, lost: [] }] : [] })
    expect((await it.payments()).filter(row => /01-(1[23]|20)/.test(row))).toEqual(['2026-01-12 招商银行:8848 -900', '2026-01-13 招商银行:8848 3000', '2026-01-20 招商银行:8848 -500'])
    expect((await it.inbox.list()).some(item => item.actions.some(action => action.label === '是同一笔，不再记'))).toBe(false)
    await whole(it)
  })

  // Any two files of one month: afterwards the days that the second one covers say what it says, and all others stay.
  const random = (seed: number) => () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 13) >>> 0) / 2 ** 32 }
  test.each(Array.from({ length: 12 }, (_, i) => i + 1))('two random files, %i', async seed => {
    const next = random(seed)
    const pick = (n: number) => Math.floor(next() * n)
    const month: Row[] = Array.from({ length: 24 }, () => {
      const day = 2 + pick(24)
      return [`01/${String(day).padStart(2, '0')}`, `01/${String(day + pick(3)).padStart(2, '0')}`, `示例${'甲乙丙'[pick(3)]}店`, 100 * (1 + pick(3))]
    })
    const part = (): Row[] => {
      const [from, to] = [pick(8), 20 + pick(8)].map(day => `01/${String(day).padStart(2, '0')}`)
      return month.filter(row => row[1] >= from && row[1] <= to && next() > 0.15).sort((a, b) => a[1].localeCompare(b[1]))
    }
    const [first, second] = [part(), part()]
    const files: File[] = seed % 2 ? [bill(first), csv(second)] : [csv(first), bill(second)]
    const it = await books()
    for (const file of files) await it.upload(file)
    const all = (rows: Row[]) => rows.map(([paid, , , cents]) => `2026-${paid.replace('/', '-')} 招商银行:8848 ${-cents}`).sort()
    const id = digest(files[1][1])
    if (!(await it.imports.list(1)).find(item => item.id === id)!.coverage[0].overlap) throw new Error('This seed tests nothing')
    const rows = async () => (await it.db.observation.findMany()).map(item => JSON.parse(item.payload) as { card: { postedAt: string }; date: string; cents: number; counterparty: string })
    const start = await rows()
    await it.replace(files[1])
    await whole(it)
    // A CSV is complete from its second to its last but one day, a mail on all of its days.
    const days = second.map(row => row[1]).sort()
    const inside = (row: Row) => seed % 2 ? row[1] > days[0] && row[1] < days[days.length - 1] : row[1] >= days[0] && row[1] <= days[days.length - 1]
    const records = await rows()
    const isInside = (row: typeof records[number]) => inside(['', row.card.postedAt.slice(5).replace('-', '/'), '', 0])
    const say = (rows: { date: string; cents: number; counterparty: string }[]) => rows.map(row => `${row.date} ${row.counterparty} ${row.cents}`).sort()
    expect(say(records.filter(row => !isInside(row)))).toEqual(say(start.filter(row => !isInside(row))))
    expect(say(records.filter(isInside))).toEqual(say(second.filter(inside).map(([paid, , counterparty, cents]) => ({ date: `2026-${paid.replace('/', '-')}`, counterparty, cents }))))
    // And back again: what both say, and what each of them alone has on its own days.
    const there = await it.payments()
    expect(there).toHaveLength(records.length)
    if ((await it.imports.list(1)).find(item => item.id === digest(files[0][1]))!.coverage[0].overlap) await it.replace(files[0])
    await whole(it)
    const back = await it.payments()
    // Only the mail is complete on its first and last day.
    if (seed % 2) for (const row of all(first)) expect(back.filter(item => item === row).length).toBeGreaterThanOrEqual(all(first).filter(item => item === row).length)
  })

  test('a question whose other payment belongs to another row is settled as well', async () => {
    for (const answer of ['是同一笔，不再记', undefined]) {
      const it = await books()
      await it.upload(csv([before, ...one]))
      const other: Row[] = [['01/12', '01/12', '示例书店', 900], ['01/13', '01/13', '示例换了名字', -3_000], ['01/20', '01/21', '示例甲店', 500]]
      await it.upload(bill(other))
      if (answer) {
        const question = (await it.inbox.list()).find(item => item.actions.some(action => action.label === answer))!
        await it.inbox.act(question.id, { action: question.actions.find(action => action.label === answer)!.id })
      }
      // This mail has both payments, one of them by the name that the CSV has.
      const file = bill([...other, one[5]])
      await it.upload(file)
      expect(await it.replace(file)).toMatchObject({ kept: 1, added: 2, removed: [{ name: '掌上生活还款' }] })
      expect((await it.payments()).filter(row => row.includes('01-13'))).toEqual(['2026-01-13 招商银行:8848 3000', '2026-01-13 招商银行:8848 3000'])
      expect(await it.db.observation.count({ where: { payload: { contains: '"unclear"' } } })).toBe(0)
      await whole(it)
    }
  })

  test('a row on a day that the file has only in part stays out', async () => {
    const it = await books()
    await it.upload(bill([...one, after]))
    const file = csv([before, ...one, ['01/18', '01/20', '示例甲店', 300]])
    expect(await it.upload(file)).toMatchObject({ overlap: { rows: 7, unmatched: 1, unclear: 0 } })
    const all = await it.payments()
    expect(await it.replace(file)).toMatchObject({ kept: 6, added: 0, removed: [], overlap: { rows: 1, unmatched: 1, unclear: 0 } })
    expect(await it.payments()).toEqual(all)
    // Once more there is nothing left to do.
    expect(await it.replace(file)).toMatchObject({ kept: 0, added: 0, removed: [] })
    expect(await it.payments()).toEqual(all)
  })

  test('what a removed row was merged with is as if the row had never been there', async () => {
    const legs = async ({ db }: Books) => (await db.transaction.findMany({ where: { mergedIntoId: null }, include: { postings: true } }))
      .map(({ effectiveAt, reason, originalAmountCents, postings }) => `${effectiveAt} ${reason} ${originalAmountCents} ${postings.map(leg => `${leg.accountId} ${Number(leg.amountCents)} ${leg.effectiveAt}`).sort().join(', ')}`).sort()
    const file = csv([before, ...one.filter(row => !row[2].includes('还款')), after])
    // The row of the wallet takes the original amount from the one of the bank.
    const wallet = wechat([['2026-01-10 08:00:00', '示例书店', 700, '1001']])
    const it = await books()
    await it.upload(pdf)
    await it.upload(wallet)
    const abroad = cardRow({ date: '0110', posted: '0111', name: '示例书店', amount: '¥7.00', country: 'US', original: '1.00' })
    await it.upload(['bill.eml', mail(section([...one.map(mailRow), abroad]))])
    expect(await it.db.transaction.count({ where: { mergedIntoId: { not: null } } })).toBe(2)
    expect(await it.db.transaction.count({ where: { originalAmountCents: 100n, sourceRecord: { source: 'wechat' } } })).toBe(1)
    await it.upload(file)
    expect(await it.replace(file)).toMatchObject({ kept: 5, added: 0, removed: [{ name: '示例书店', lost: [] }, { name: '掌上生活还款', lost: [] }] })
    const plain = await books()
    await plain.upload(pdf)
    await plain.upload(wallet)
    await plain.upload(file)
    expect(await legs(it)).toEqual(await legs(plain))
  })

  test('a shop row stays with its payment, and counts by itself when the payment goes', async () => {
    const order: jd.Order = { day: '2026-01-07', goods: '示例电水壶', cents: 1_300, paid: '招商银行信用卡(8848)', order: '300000000001' }
    const paid: Row = ['01/07', '01/08', '京东支付-京东商城', 1_300]
    const shop: File = ['京东.csv', csvBytes(jd.file([order, jd.back(order, '2026-01-09', 300)]))]
    for (const has of [true, false]) {
      const it = await books()
      await it.upload(shop)
      await it.upload(bill([...one, paid]))
      const payment = (await find(it, '2026-01-07'))[0]
      await note(it, payment.id, { note: '示例备注', noteEditedAt: new Date() })
      const own = async () => (await it.db.transaction.findMany({ where: { sourceRecord: { source: 'jd_shop' } }, orderBy: { effectiveAt: 'asc' } }))
      expect((await own()).map(row => [row.mergedIntoId, row.parentId])).toEqual([[payment.id, null], [null, payment.id]])
      const file = csv([before, ...one, ...has ? [paid] : [], after])
      await it.upload(file)
      const all = await it.payments()
      expect(await it.replace(file)).toMatchObject({ kept: has ? 7 : 6, added: 0, removed: has ? [] : [{ date: '2026-01-07', cents: 1_300, lost: ['备注'] }] })
      const [purchase, refund] = await own()
      expect([purchase.mergedIntoId, refund.parentId, refund.reason]).toEqual(has ? [payment.id, payment.id, null] : [null, purchase.id, null])
      // Counted once before and after.
      expect(await it.payments()).toEqual(all)
      await whole(it)
    }
  })

  test('an answer about a shop holds when the days come from a file that names the shop, and the question goes when they come back', async () => {
    const shop: File = ['京东.csv', csvBytes(jd.file([{ day: '2026-01-07', goods: '示例电水壶', cents: 1_300, paid: '招商银行信用卡(8848)', order: '300000000001' }]))]
    const paid = (name: string): Row => ['01/07', '01/08', name, 1_300]
    const [first, later] = [bill([...one, paid('示例支付公司')]), csv([before, ...one, paid('京东支付-京东商城'), after])]
    const it = await books()
    await it.upload(shop)
    await it.upload(first)
    const question = async () => (await it.inbox.list()).filter(item => item.actions.some(action => action.label.startsWith('是另一笔')))
    await it.inbox.act((await question())[0].id, { action: 'captured' })
    const own = async () => (await it.db.transaction.findFirstOrThrow({ where: { sourceRecord: { source: 'jd_shop' } } }))
    const counted = async () => ({ state: (await own()).state, mergedIntoId: (await own()).mergedIntoId })
    await it.upload(later)
    expect(await question()).toEqual([])
    const all = await it.payments()
    for (let round = 0; round < 2; round++) {
      await it.replace(later)
      expect((await question()).map(item => item.detail)).toEqual([expect.stringContaining('「bill.csv」里')])
      expect([await counted(), await it.payments()]).toEqual([{ state: 'posted', mergedIntoId: null }, all])
      await it.replace(first)
      expect([await question(), await counted(), await it.payments(), (await own()).reason]).toEqual([[], { state: 'posted', mergedIntoId: null }, all, null])
    }
    await whole(it)
    await it.replace(later)
    await it.inbox.act((await question())[0].id, { action: 'not_charged' })
    expect((await own()).mergedIntoId).not.toBeNull()
    expect(await it.payments()).toHaveLength(all.length - 1)
  })

  test('an answer about a loan holds when the days come from a file that names the shop, and the question goes when they come back', async () => {
    const shop: File = ['京东.csv', csvBytes(jd.file([{ day: '2026-01-07', shop: '京东金融', goods: '白条还款', cents: 1_300, way: '不计收支', paid: '招商银行信用卡(8848)', order: '300000000001' }]))]
    const paid = (name: string): Row => ['01/07', '01/08', name, 1_300]
    const [first, later] = [bill([...one, paid('示例支付公司')]), csv([before, ...one, paid('京东支付-京东商城'), after])]
    const it = await books()
    await it.upload(first)
    const transactionId = (await find(it, '2026-01-07'))[0].id
    await it.db.account.create({ data: { id: 'loan', name: '示例车贷', kind: 'liability', dashboardGroup: 'loan', mode: 'manual', personId: 1 } })
    await it.db.loan.create({ data: { accountId: 'loan', dueDay: 7, converted: false } })
    await it.db.balanceSnapshot.create({ data: { id: 'loan', accountId: 'loan', balanceCents: -1_000_000n, effectiveAt: snapshotTime('2026-01-01') } })
    await it.db.loanChoice.create({ data: { transactionId, loanId: 'loan' } })
    await it.upload(shop)
    const question = async () => (await it.inbox.list()).filter(item => item.detail.startsWith('你回答过这是')).map(item => [item.id, item.detail])
    const own = async () => (await it.db.transaction.findFirstOrThrow({ where: { sourceRecord: { source: 'jd_shop' } } }))
    const loan = () => it.db.loanChoice.findMany()
    const state = async () => [(await own()).state, (await own()).reason, await loan(), await it.payments()]
    await it.upload(later)
    const [start, said] = [await state(), await loan()]
    expect([await question(), start.slice(0, 2), said]).toEqual([[], ['unresolved', 'possible_same_payment'], [{ transactionId, loanId: 'loan' }]])
    for (let round = 0; round < 2; round++) {
      await it.replace(later)
      expect([(await question()).map(([, detail]) => detail), (await own()).reason, await loan()]).toEqual([['你回答过这是「示例车贷」的还款。但「京东.csv」里，同样金额的一笔写着是还京东白条，看来是同一笔钱。现在仍按还「示例车贷」记。'], 'loan_contradicted', said])
      await it.replace(first)
      expect([await question(), await state()]).toEqual([[], start])
      await whole(it)
    }
    await it.replace(later)
    await it.inbox.act((await question())[0][0], { action: 'loan' })
    const settled = await state()
    expect(settled.slice(0, 3)).toEqual(['voided', 'loan_kept', said])
    for (const file of [first, later, first]) {
      await it.replace(file)
      expect([await question(), await state()]).toEqual([[], settled])
      await whole(it)
    }
  })

  test.each(['wechat.csv', '京东.csv'])('an answer about an exchange holds when the days come from another file, and the question goes when that file has the payment of %s too', async which => {
    const rows = [{ date: '2026-01-05', cents: -2_000, summary: '快捷支付', party: '示例面馆' }, { date: '2026-01-10', cents: -500_000, summary: '转账汇款', party: '示例公司' }, { date: '2026-01-15', cents: 1_000, summary: '汇入汇款', party: '示例公司' }]
    const paid = { date: '2026-01-10', cents: -500_000, summary: '快捷支付', party: which === '京东.csv' ? '京东支付-京东商城' : '财付通-示例商店' }
    const last = { date: '2026-01-21', cents: 321, summary: '账户结息', party: '' }
    const first: File = ['a.pdf', debitPdf(rows, { opening: 2_000_000, period: ['2026-01-04', '2026-01-16'] })]
    let balance = 2_000_000 + 1_000
    const own = [{ date: '2026-01-03', cents: -1_000, summary: '快捷支付', party: '示例书店' }, rows[0], rows[1], paid, rows[2], last]
    const later: File = ['records.csv', csvBytes([['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要'],
      ...own.map(row => [row.date, 'CNY', yuan(row.cents), yuan(balance += row.cents), row.summary, row.party, ''])])]
    const cells = cib.cells()
    const hkd: File = ['兴业.xlsx', cib.write([...cells.slice(0, 11).map(row => row[0] === '卡内账户' ? [row[0], '002 活期储蓄存款 港币 现汇'] : row),
      ['2026-01-11 10:00:00', '2026-01-11', '', '5400.00', '15400.00', '结汇', '示例银行', '', '', '', '手机银行', ''], cells[cells.length - 1]])]
    const pay: File = which === '京东.csv' ? [which, csvBytes(jd.file([{ day: '2026-01-10', goods: '示例电器', cents: 500_000, paid: '招商银行储蓄卡(5500)', order: '300000000001' }]))] : [which, csvBytes([['微信支付账单明细'], ['共1笔记录'], ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注'],
      ['2026-01-10 10:00:00', '商户消费', '示例商店', '示例商品', '支出', '5000.00', '招商银行储蓄卡(5500)', '支付成功', 'w1', 'w1', '/']])]
    const it = await books()
    await it.upload(first)
    await it.upload(hkd)
    const question = async (text: string) => (await it.inbox.list()).filter(item => item.detail.startsWith(text))
    await it.inbox.act((await question('possible_exchange'))[0].id, { action: 'exchange' })
    await it.upload(pay)
    const asked = async () => (await question('你回答过「是自己换汇」')).length
    const exchange = async () => (await it.db.ownerCorrection.findMany({ where: { field: 'exchange' }, orderBy: { eventId: 'asc' } })).map(row => [row.eventId, row.value])
    const [said, all] = [await exchange(), await it.payments()]
    expect([said.length, await asked()]).toEqual([2, 1])
    await it.upload(later)
    for (let round = 0; round < 2; round++) {
      await it.replace(later)
      // The bank has the payment of the wallet beside the exchange now.
      expect([await asked(), await exchange(), await it.db.transaction.count({ where: { mergedIntoId: { not: null } } })]).toEqual([0, said, 1])
      await it.replace(first)
      expect([await asked(), await exchange(), (await it.payments()).filter(row => all.includes(row))]).toEqual([1, said, all])
      await whole(it)
    }
  })

  test('an account that the owner chose holds when the days come from another file, and the question comes and goes with its payment', async () => {
    const rows = [{ date: '2026-01-05', cents: -2_000, summary: '快捷支付', party: '示例面馆' }, { date: '2026-01-15', cents: 1_000, summary: '汇入汇款', party: '示例公司' }]
    const first: File = ['a.pdf', debitPdf(rows, { opening: 2_000_000, period: ['2026-01-04', '2026-01-16'] })]
    let balance = 2_000_000 + 1_000
    const own = [{ date: '2026-01-03', cents: -1_000, summary: '快捷支付', party: '示例书店' }, rows[0], { date: '2026-01-10', cents: -500_000, summary: '快捷支付', party: '京东支付-京东商城' }, rows[1], { date: '2026-01-21', cents: 321, summary: '账户结息', party: '' }]
    const later: File = ['records.csv', csvBytes([['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要'],
      ...own.map(row => [row.date, 'CNY', yuan(row.cents), yuan(balance += row.cents), row.summary, row.party, ''])])]
    const cells = cib.cells()
    const it = await books()
    await it.upload(['兴业.xlsx', cib.write([...cells.slice(0, 11), ['2026-01-02 10:00:00', '2026-01-02', '1.00', '', '9999.00', '快捷支付', '示例店', '', '', '', '手机银行', ''], cells[cells.length - 1]])])
    await it.upload(first)
    await it.upload(['京东.csv', csvBytes(jd.file([{ day: '2026-01-10', goods: '示例电器', cents: 500_000, paid: '', order: '300000000001' }]))])
    const account = (await it.db.account.findFirstOrThrow({ where: { id: { startsWith: 'bank:兴业银行:' } } })).id
    await it.inbox.act((await it.inbox.list()).find(item => item.detail === 'unknown_funding_account')!.id, { action: 'funding_account', value: account })
    const asked = async () => (await it.inbox.list()).filter(item => item.detail.startsWith('你选过')).length
    const answer = () => it.db.ownerCorrection.findMany()
    const [said, all] = [await answer(), await it.payments()]
    expect([said.length, await asked()]).toEqual([1, 0])
    await it.upload(later)
    for (let round = 0; round < 2; round++) {
      await it.replace(later)
      expect([await asked(), await answer(), await it.db.transaction.count({ where: { mergedIntoId: { not: null } } })]).toEqual([1, said, 0])
      await it.replace(first)
      expect([await asked(), await answer(), (await it.payments()).filter(row => all.includes(row))]).toEqual([0, said, all])
      await whole(it)
    }
  })

  test('debit card: the balances say which of equal rows is which', async () => {
    const it = await books('cmb-debit')
    await it.upload(debitCsv(2))
    const all = await it.payments()
    const ids = async () => (await it.db.transaction.findMany({ orderBy: { id: 'asc' }, select: { id: true, effectiveAt: true, amountCents: true } }))
    const rows = await ids()
    const balances = await it.db.balanceSnapshot.findMany({ orderBy: { id: 'asc' } })
    // The first day and the last one of the CSV stay as they are, and so does everything before it.
    expect(await it.replace(debitCsv(2))).toMatchObject({ kept: 3, added: 0, removed: [] })
    expect([await it.payments(), await ids()]).toEqual([all, rows])
    await whole(it)
    expect(await it.db.balanceSnapshot.findMany({ orderBy: { id: 'asc' } })).toEqual(balances)
  })
})
