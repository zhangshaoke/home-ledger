import type { Utilities, UtilityEstimate } from '@ledger/shared'

const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
const item = (values: Partial<UtilityEstimate> & Pick<UtilityEstimate, 'kind' | 'name'>): UtilityEstimate => ({
  unit: null, prepaid: true, last: null, monthly: null, months: [], runsOut: null, next: null, tier: null, coming: [], valley: null, misfits: [],
  derivedPrice: null, anchor: null, unusual: null, fills: null, topUp: null, notes: [], note: values.notes?.[0] ?? null, ...values,
})
/** Invented figures. */
export const utilities: Utilities = {
  utilities: [
    item({ kind: 'electricity', name: '电费', unit: '度', last: { date: '2026-11-08', cents: 50000 },
      monthly: { cents: 21000, lowCents: 17000, highCents: 25000, months: months.slice(0, 5), bills: 4, certainty: 'fair' },
      months: [14210, 26345, 28190, 19000, 12050, 18000].map((cents, i) => ({ month: months[i]!, cents, units: Math.round(cents / 45), bill: i !== 3 && i < 5, open: i === 5 })),
      runsOut: { from: '2026-12-20', to: '2027-01-08', due: false }, next: { date: '2026-12-29', cents: 50000 },
      tier: { year: '2026', used: 3150, number: 2, count: 3, basis: 'bills', price: .45, peak: .618, valley: .338, left: 1650, nextPrice: .7, nextMonth: null, resetPrice: .4, assumedDays: 0 },
      coming: [{ month: '2026-12', cents: 26000, lowCents: 21000, highCents: 31000, tier: 2 }, { month: '2027-01', cents: 24000, lowCents: 19000, highCents: 29000, tier: 1 }, { month: '2027-02', cents: 22000, lowCents: 18000, highCents: 26000, tier: 1 }],
      valley: { share: .6, source: 'bills' }, misfits: ['2026-10'], anchor: { type: 'bill', date: '2026-10-31', estimated: 14000, actual: 12050, unit: 'cents' }, unusual: { month: '2026-08', cents: 28000, usualCents: 19000 } }),
    item({ kind: 'water', name: '水费', unit: '立方米', prepaid: false, last: { date: '2026-11-12', cents: 3780 }, derivedPrice: 3.15,
      monthly: { cents: 3500, lowCents: 3000, highCents: 4000, months, bills: 0, certainty: 'good' }, months: months.map(month => ({ month, cents: 3500, units: 12, bill: false, open: month === '2026-11' })), next: { date: '2026-12-12', cents: 3500 } }),
    item({ kind: 'gas', name: '燃气费', unit: '立方米', last: { date: '2026-11-02', cents: 10000 }, notes: ['只有一次缴费，再缴一次后才能推算。'] }),
    item({ kind: 'phone', name: '话费', notes: ['流水里还没有找到这类缴费。'] }),
    item({ kind: 'fuel', name: '加油费', prepaid: false, last: { date: '2026-10-20', cents: 30000 }, fills: { times: 2, usualCents: 31000 }, notes: ['只找到 2 笔，可能不全。'],
      monthly: { cents: 13000, lowCents: 8000, highCents: 18000, months: months.slice(2, 4), bills: 0, certainty: 'rough' }, months: months.slice(2, 4).map(month => ({ month, cents: 13000, units: null, bill: false, open: false })) }),
  ],
  total: null,
  missing: ['燃气费', '话费'],
  tariffs: [{ id: 'default', kind: 'electricity', validFrom: '2024-05-30', timeOfUse: true, valleyShare: null, source: '示例单价表 https://example.com/tariff', sourceDate: '2024-05-30',
    tiers: [{ upTo: 2760, price: .538, peak: .568, valley: .288 }, { upTo: 4800, price: .588, peak: .618, valley: .338 }, { upTo: null, price: .838, peak: .868, valley: .588 }] }],
  needsProvince: false,
  petrol: { province: '浙江', validFrom: '2026-11-13', price92: 8.34, price95: 8.87, change92: -.12, change95: .05, source: '东方财富', fetchedOn: '2026-11-22', stale: false },
  readings: [{ id: 'bill', kind: 'electricity', type: 'bill', date: '2026-10-31', fromDate: '2026-10-01', cents: 12050, units: 268 }],
}
