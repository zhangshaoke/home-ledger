import { bankKey, loanLedgers, type LoanLedger } from './loans.test-helper'

jest.setTimeout(60_000)
const ledgers = loanLedgers()
beforeAll(() => ledgers.before())
afterEach(() => ledgers.close())
afterAll(() => ledgers.after())
const rows = (it: LoanLedger) => it.db.balanceSnapshot.findMany({ orderBy: [{ accountId: 'asc' }, { effectiveAt: 'asc' }], select: { accountId: true, effectiveAt: true, balanceCents: true, acknowledged: true } })
const months = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04']
const pages = async (it: LoanLedger) => JSON.parse(JSON.stringify(await Promise.all(months.map(async month => [await it.metrics.overview('month', month), await it.metrics.accounts(month)])))) as unknown
async function ledger() {
  const it = await ledgers.create()
  const id = await it.loan()
  for (const month of ['02', '03', '04']) await it.pay('m' + month, `2026-${month}-20`, 5_000_00)
  const principal = async (date: string) => (await it.loans.view(id)).principals.find(item => item.date === date)!.id
  return { it, id, principal }
}

describe('a typed principal', () => {
  it('is corrected as if it had been typed right the first time', async () => {
    const { it, id, principal } = await ledger()
    await it.type(id, '2026-02-28', 797_400_00)
    const right = { rows: await rows(it), pages: await pages(it) }
    for (const [date, cents] of [['2026-02-28', 779_400_00], ['2026-03-10', 797_400_00], ['2026-04-01', 1_00]] as const) {
      await it.loans.removePrincipal(id, await principal('2026-02-28'))
      await it.type(id, date, cents)
      const wrong = await rows(it)
      const key = await principal(date)
      const preview = await it.loans.previewPrincipal(id, key, { date: '2026-02-28', cents: 797_400_00 })
      // The preview keeps nothing, and says what the pages say afterwards.
      expect(await rows(it)).toEqual(wrong)
      const before = (await it.metrics.overview('month', '2026-04')).netWorth.total.cents
      await it.loans.setPrincipal(id, key, { date: '2026-02-28', cents: 797_400_00 })
      expect(await rows(it)).toEqual(right.rows)
      expect(await pages(it)).toEqual(right.pages)
      const after = (await it.metrics.overview('month', '2026-04')).netWorth.total.cents
      expect(preview.changes.find(({ month, name }) => month === '2026-04' && name === '月末净资产')).toEqual(before === after ? undefined : expect.objectContaining({ before, after }))
      // On the second day the estimate had said the same already.
      expect(preview.changes.length > 0).toBe(cents !== 797_400_00)
    }
  })

  it('is deleted as if it had never been typed', async () => {
    const { it, id, principal } = await ledger()
    const without = { rows: await rows(it), pages: await pages(it) }
    await it.type(id, '2026-03-31', 700_000_00)
    const key = await principal('2026-03-31')
    const full = await rows(it)
    const preview = await it.loans.previewPrincipal(id, key, null)
    expect(await rows(it)).toEqual(full)
    expect(preview.changes.find(({ month, name }) => month === null && name === '贷款')).toBeDefined()
    await it.loans.removePrincipal(id, key)
    expect(await rows(it)).toEqual(without.rows)
    expect(await pages(it)).toEqual(without.pages)
  })

  it('moves the beginning when it was the first one', async () => {
    const { it, id, principal } = await ledger()
    await it.type(id, '2026-02-28', 797_400_00)
    await it.loans.removePrincipal(id, await principal('2026-01-31'))
    expect((await it.loans.view(id)).principals).toEqual([expect.objectContaining({ date: '2026-02-28', state: 'first' })])
    expect(await it.bridge('2026-01')).toMatchObject({ total: 1_000_000_00, change: 0 })
    expect(await it.bridge('2026-02')).toMatchObject({ change: null, loan_start: -797_400_00, unexplained: 0 })
    await it.loans.setPrincipal(id, await principal('2026-02-28'), { date: '2025-12-31', cents: 802_600_00 })
    expect(await it.bridge('2026-02')).toMatchObject({ unexplained: 0, adjustments: 0 })
    expect((await it.loans.view(id)).principals[0].date).toBe('2025-12-31')
  })

  it('cannot be deleted when it is the only one', async () => {
    const { it, id, principal } = await ledger()
    const key = await principal('2026-01-31')
    const before = await rows(it)
    for (const call of [() => it.loans.previewPrincipal(id, key, null), () => it.loans.removePrincipal(id, key)]) await expect(call()).rejects.toThrow('不再记这笔贷款')
    expect(await rows(it)).toEqual(before)
    await it.loans.setPrincipal(id, key, { date: '2026-01-30', cents: 800_100_00 })
    expect((await it.loans.view(id)).principals).toMatchObject([{ date: '2026-01-30', cents: 800_100_00 }])
  })

  it('does not replace the one of another day', async () => {
    const { it, id, principal } = await ledger()
    await it.type(id, '2026-02-28', 797_400_00)
    const before = await rows(it)
    const key = await principal('2026-02-28')
    await expect(it.loans.previewPrincipal(id, key, { date: '2026-01-31', cents: 5 })).rejects.toThrow('这一天已经填过')
    await expect(it.loans.setPrincipal(id, key, { date: '2026-01-31', cents: 5 })).rejects.toThrow('这一天已经填过')
    expect(await rows(it)).toEqual(before)
  })

  it('asks again about the next one, which was accepted beside the wrong one', async () => {
    const { it, id, principal } = await ledger()
    await it.type(id, '2026-02-28', 797_400_00)
    await it.type(id, '2026-03-31', 790_000_00)
    await it.type(id, '2026-04-30', 780_000_00)
    await it.db.balanceSnapshot.updateMany({ where: { accountId: id }, data: { acknowledged: true } })
    await it.loans.setPrincipal(id, await principal('2026-02-28'), { date: '2026-02-28', cents: 797_000_00 })
    expect((await rows(it)).filter(row => row.accountId === id).map(({ acknowledged }) => acknowledged)).toEqual([true, false, false, true])
    // At its new place it stands before another one.
    await it.loans.setPrincipal(id, await principal('2026-02-28'), { date: '2026-04-10', cents: 789_000_00 })
    expect((await rows(it)).filter(row => row.accountId === id).map(({ acknowledged }) => acknowledged)).toEqual([true, false, false, false])
  })

  it('refuses what is no figure, and never touches another balance', async () => {
    const { it, id, principal } = await ledger()
    await it.type(id, '2026-02-28', 797_400_00)
    const other = await it.loan({ name: '合成车贷', principalCents: 90_000_00, payments: [] })
    const key = await principal('2026-02-28')
    const before = await rows(it)
    for (const body of [{}, { date: '2026-02-28' }, { cents: 5 }, { date: '2999-01-01', cents: 5 }, { date: '2026-02-30', cents: 5 }, { date: '2026-02-28T10:00', cents: 5 }, { date: '2026-02-28', cents: -5 }, { date: '2026-02-28', cents: 1.5 }, { date: '2026-02-28', cents: '5' }]) {
      await expect(it.loans.setPrincipal(id, key, body as never)).rejects.toMatchObject({ status: 400 })
      await expect(it.loans.previewPrincipal(id, key, body as never)).rejects.toMatchObject({ status: 400 })
    }
    for (const [loan, principal] of [[id, 'none'], [id, 'bank-opening'], [other, key], [bankKey, 'bank-opening'], ['none', key]]) {
      await expect(it.loans.removePrincipal(loan, principal)).rejects.toMatchObject({ status: 404 })
      await expect(it.loans.setPrincipal(loan, principal, { date: '2026-02-27', cents: 5 })).rejects.toMatchObject({ status: 404 })
    }
    expect(await rows(it)).toEqual(before)
  })
})
