import { type File } from './identity.test-helper'
import { cardRow, dailyMail, mail, section } from './parsers/cmb-credit.test-helper'
import { after, allDebit, before, bill, books, csv, debitCsv, mailRow, pdf, type Row, same } from './two-formats.test-helper'

// An account in two formats. Nothing may be booked twice or get lost.
describe('credit card: the mail and the CSV', () => {
  const wanted = ['2026-01-03 招商银行:8848 -500', '2026-01-05 招商银行:8848 -2100', '2026-01-08 招商银行:8848 -20000', '2026-01-08 招商银行:8848 -20000', '2026-01-10 招商银行:8848 -1000',
    '2026-01-11 招商银行:8848:USD -1234', '2026-01-12 招商银行:8848 50000', '2026-01-13 招商银行:8848 3000', '2026-01-18 招商银行:8848 -5500']

  test('the CSV adds to the books of version 1.0.0 only what the mail does not cover', async () => {
    const it = await books('cmb-credit')
    expect(await it.upload(csv([before, ...same, after]))).toMatchObject({ name: '招行信用卡', overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
    // The same again, in a file with other bytes.
    await it.upload(csv([before, ...same, after, ['01/20', '01/21', '示例书店', 100]]))
    expect(await it.payments()).toEqual([...wanted, '2026-01-20 招商银行:8848 -100'])
  })

  test('the CSV alone uses the one account of all cards', async () => {
    const it = await books()
    await it.upload(csv(same))
    expect(await it.db.account.findMany({ where: { id: { startsWith: 'bank:' } }, select: { id: true, name: true, kind: true } })).toEqual([{ id: 'bank:招商银行:8848', name: '招商银行信用卡 8848', kind: 'liability' }])
  })

  test('the mail as this version reads it covers the same days', async () => {
    const it = await books()
    await it.upload(bill())
    expect(await it.upload(csv([before, ...same, after]))).toMatchObject({ overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted.filter(row => !row.includes('USD')))
  })

  test('the mail after the CSV is kept unbooked with a notice, and brings only what the CSV does not have', async () => {
    const it = await books()
    await it.upload(csv([before, ...same, after]))
    const mailed: File = ['bill.eml', mail(section(same.map(mailRow)) + section([cardRow({ date: '0111', posted: '0112', name: 'EXAMPLE SHOP', amount: '$12.34', country: 'US', original: '12.34' })], 'USD'))]
    expect(await it.upload(mailed)).toMatchObject({ overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
    expect(await it.db.sourceRecord.count()).toBe(9)
  })

  test.each([['mail', ''], ['CSV', ''], ['mail', '8848'], ['CSV', '8848']])('a repayment without a card in the mail is the same one, first the %s, and the CSV prints "%s"', async (first, card) => {
    const without = (rows: Row[], printed: string) => rows.map(([paid, posted, name, cents, own]): Row => [paid, posted, name, cents, cents < 0 ? printed : own])
    const it = await books()
    const files = [bill(without(same, '')), csv(without(same, card))]
    if (first === 'CSV') files.reverse()
    await it.upload(files[0], '8848')
    expect(await it.upload(files[1], '8848')).toMatchObject({ overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    const payments = await it.payments()
    expect(payments).toEqual(wanted.filter(row => !/USD|01-03|01-18/.test(row)))
    expect(await it.replace(files[1])).toMatchObject({ added: 0, removed: [] })
    expect(await it.payments()).toEqual(payments)
  })

  test('a repayment without a card that only the mail has is booked when the mail takes the place of the CSV', async () => {
    const it = await books()
    const mail = bill([...same, ['', '01/11', '掌上生活还款', -700, '']])
    await it.upload(csv([before, ...same, after]))
    expect(await it.upload(mail)).toMatchObject({ overlap: { rows: 7, unmatched: 1, unclear: 0 } })
    expect(await it.replace(mail)).toMatchObject({ added: 1, removed: [] })
    expect((await it.payments()).filter(row => row.startsWith('2026-01-11'))).toHaveLength(1)
  })

  test('a row that the mail does not have on its days is named, and not booked', async () => {
    const it = await books('cmb-credit')
    const payments = await it.payments()
    expect(await it.upload(csv([...same, ['01/10', '01/11', '示例书店', 800]]))).toMatchObject({ overlap: { rows: 7, unmatched: 1, unclear: 0 } })
    expect(await it.payments()).toEqual(payments)
  })

  test('a month that only the CSV has is booked, and its last day is asked when the names differ', async () => {
    const it = await books()
    await it.upload(csv([before, ...same]))
    // The last day of the CSV can be incomplete. Here the mail has another name for the same amount, and an amount of its own.
    const other: Row = ['01/13', '01/13', '示例换了名字', -3_000]
    expect(await it.upload(bill([other, ['01/12', '01/13', '示例书店', 900]]))).toMatchObject({ overlap: { rows: 0, unmatched: 0, unclear: 1 } })
    const open = (await it.payments()).filter(row => /01-1[23]/.test(row))
    expect(open).toEqual(['2026-01-12 招商银行:8848 -900', '2026-01-12 招商银行:8848 50000', '2026-01-13 unresolved 招商银行:8848 3000', '2026-01-13 招商银行:8848 3000'])
    const question = (await it.inbox.list()).find(item => item.actions.some(action => action.label === '是同一笔，不再记'))!
    await it.inbox.act(question.id, { action: question.actions.find(action => action.label === '是另一笔，记下来')!.id })
    expect((await it.payments()).filter(row => row.startsWith('2026-01-13'))).toEqual(['2026-01-13 招商银行:8848 3000', '2026-01-13 招商银行:8848 3000'])
    // The same mail in other bytes changes nothing.
    const again = bill([other])
    await it.upload(['again.eml', mail(section([other, ['01/12', '01/13', '示例书店', 900] as Row].map(mailRow)), undefined, true)])
    expect(await it.db.sourceRecord.count()).toBe(9)
    // The question is no part of its id: in books without the CSV it is the same row.
    const plain = await books()
    await plain.upload(again)
    const [{ id }] = await plain.db.sourceRecord.findMany()
    expect(await it.db.sourceRecord.count({ where: { id } })).toBe(1)
  })

  test('a row that another mail has is no other format of it', async () => {
    const it = await books()
    await it.upload(bill([after]))
    await it.upload(csv([['01/24', '01/25', '示例甲店', 100]]))
    // The next bill has the same shop, day of payment and amount once more.
    expect(await it.upload(bill([['01/18', '01/25', '示例书店', 5_500]]))).not.toHaveProperty('overlap')
    expect(await it.payments()).toEqual(['2026-01-18 招商银行:8848 -5500', '2026-01-18 招商银行:8848 -5500', '2026-01-24 招商银行:8848 -100'])
  })

  test('a row of the daily mail is confirmed by the bill, not taken for a row of the CSV', async () => {
    const it = await books()
    await it.upload(['cmb-daily.eml', dailyMail('2026-01-18', [{ time: '10:11:12', amount: 'CNY 55.00', name: '示例书店' }])])
    await it.upload(csv([['01/19', '01/20', '示例甲店', 100]]))
    expect(await it.upload(bill([after]))).not.toHaveProperty('overlap')
    expect(await it.db.sourceRecord.count({ where: { confirmedById: { not: null } } })).toBe(1)
    expect(await it.payments()).toEqual(['2026-01-18 招商银行:8848 -5500', '2026-01-19 招商银行:8848 -100'])
  })

  test('a payment that the bill and the daily mail have is one payment, so a second equal row of the CSV is named', async () => {
    const it = await books()
    await it.upload(['cmb-daily.eml', dailyMail('2026-01-18', [{ time: '10:11:12', amount: 'CNY 55.00', name: '示例书店' }])])
    await it.upload(bill([after]))
    expect(await it.upload(csv([after, after]))).toMatchObject({ overlap: { rows: 2, unmatched: 1, unclear: 0 } })
    expect(await it.payments()).toEqual(['2026-01-18 招商银行:8848 -5500'])
  })

  test.each([['before', 0], ['after', 1]])('the daily mail %s the CSV is the same payments', async (_, first) => {
    const daily: File = ['cmb-daily.eml', dailyMail('2026-01-08', [{ time: '10:11:12', amount: 'CNY 200.00', name: '示例加油站' }, { time: '10:11:12', amount: 'CNY 200.00', name: '示例加油站' }])]
    // A day on which the bill books something else. The mail of a day covers nothing.
    const other: File = ['cmb-daily.eml', dailyMail('2026-01-12', [{ time: '10:00:00', amount: 'CNY 7.00', name: '示例药店' }])]
    const it = await books()
    const files = [[daily, other], [csv(same)]]
    for (const i of [first, 1 - first]) for (const file of files[i]) await it.upload(file)
    await it.upload(bill())
    expect(await it.payments()).toEqual([...wanted.filter(row => !/USD|01-03|01-18/.test(row)), '2026-01-12 招商银行:8848 -700'].sort())
    // The mail knows the time.
    expect(await it.db.transaction.count({ where: { effectiveAt: '2026-01-08 10:11:12' } })).toBe(2)
  })
})

describe('debit card: the PDF and the CSV', () => {
  const wanted = allDebit.map(row => `${row.date} 招商银行:5500 ${row.cents}`).sort()

  test('the CSV adds to the books of version 1.0.0 what the balances prove to be new', async () => {
    const it = await books('cmb-debit')
    expect(await it.upload(debitCsv(2))).toMatchObject({ name: '招行储蓄卡', overlap: { rows: 6, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
  })

  test('the PDF after the CSV brings only the days before it', async () => {
    const it = await books()
    await it.upload(debitCsv(3))
    // 2026-01-09 is in the CSV only in part: of three equal looking rows it has two, and the balances tell which.
    expect(await it.upload(pdf)).toMatchObject({ overlap: { rows: 5, unmatched: 0, unclear: 0 } })
    expect(await it.payments()).toEqual(wanted)
    expect(await it.db.observation.count({ where: { payload: { contains: '"origin"' } } })).toBe(7)
    expect(await it.db.observation.count()).toBe(10)
  })

  test('another card of the bank is another account', async () => {
    const it = await books('cmb-debit')
    expect(await it.upload(debitCsv(2), '6600')).not.toHaveProperty('overlap')
    expect((await it.payments()).filter(row => row.includes(':6600'))).toHaveLength(8)
  })
})
