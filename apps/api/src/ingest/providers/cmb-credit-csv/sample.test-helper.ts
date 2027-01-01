import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地金额']
// cents is what is owed, as the bank prints it. day is the day of booking. Every name, number and amount is invented.
type Payment = { day: string; paid?: string; cents: number; party: string; card?: string; place?: string }
const payments: Payment[] = [
  { day: '2025-12-29', cents: -230_000, party: '掌上生活还款', place: '-2,300.00' },
  { day: '2025-12-31', paid: '2025-12-30', cents: 2_350, party: '财付通-示例面包店', place: '23.50(CN)' },
  { day: '2025-12-31', paid: '2025-12-30', cents: 2_350, party: '财付通-示例面包店', place: '23.50(CN)' },
  { day: '2026-01-02', paid: '2025-12-31', cents: 800_000, party: '示例家电', place: '8,000.00(CN)' },
  { day: '2026-01-04', paid: '2026-01-03', cents: -390, party: '示例饭票', place: '-3.90(CN)' },
  { day: '2026-01-06', paid: '2026-01-05', cents: 12_800, party: '支付宝-示例超市', place: '128.00(CN)' },
  { day: '2026-01-08', paid: '2026-01-06', cents: 7_210, party: 'EXAMPLE STORE', place: '10.00(US)' },
  { day: '2026-01-09', cents: 30_000, party: '示例年费', place: '300.00' },
  { day: '2026-01-12', paid: '2026-01-11', cents: 4_350, party: '示例餐厅', card: '9999', place: '43.50(CN)' },
  { day: '2026-01-14', cents: -500, party: '示例活动返现', place: '-5.00' },
]
const grouped = (cents: number) => yuan(cents).replace(/\B(?=(\d{3})+\.)/g, ',')
const short = (day = '') => day.slice(5).replace('-', '/')

const cells = (from?: string, to?: string) => [
  ['招商银行信用卡对账单（个人消费卡账户 2026年01月）（补）'],
  columns,
  ...inDays(payments, from, to).map(({ day, paid, cents, party, card = '8848', place = '' }) => [short(paid), short(day), party, grouped(cents), card, place]),
]
const whole = cells()
const change = (line: number, column: number, text: string) => whole.map((row, i) => i === line ? row.map((cell, j) => j === column ? text : cell) : row)

export default {
  file: 'CreditCardReckoning.csv', cells, write: csvBytes, amounts: ['人民币金额'],
  rejects: {
    'no title': whole.slice(1),
    'a title without a month': change(0, 0, '招商银行信用卡对账单'),
    'a day that does not exist': change(4, 1, '02/30'),
    'a day of booking in another month': change(4, 1, '11/20'),
    'a day after the month of the bill': change(4, 1, '02/03'),
    'no day of booking': change(4, 1, ''),
    'an unreadable card number': change(4, 4, '88x8'),
  },
} satisfies Sample
