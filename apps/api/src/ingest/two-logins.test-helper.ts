import { csv } from './fixtures.test-helper'

/** Invented people. None of these texts may be found in the database, a log or an answer. */
export const headers = {
  a: ['姓名：合成户主甲', '支付宝账户：holder-a@example.com'], b: ['姓名：合成户主乙', '支付宝账户：holder-b@example.com'],
  wa: ['微信昵称：[合成昵称甲]'], wb: ['微信昵称：[合成昵称乙]'],
}
export const headerValues = ['合成户主甲', '合成户主乙', 'holder-a@example.com', 'holder-b@example.com', '合成昵称甲', '合成昵称乙']

type Ali = { at?: string; type?: string; party?: string; text?: string; direction?: string; amount: string; method?: string; status?: string; ref?: string }
export const ali = (id: string, { at = '2026-03-05 12:00:00', type = '餐饮美食', party = '合成面馆', text = '合成午餐', direction = '支出', amount, method = '余额宝', status = '交易成功', ref = '' }: Ali) =>
  [at, type, party, '', text, direction, amount, method, status, id, ref, '']
export const alipayFile = (rows: string[][], holder: string[] = [], exportAt = '2026-04-01 08:00:00') => csv(rows, { alipay: true, holder, exportAt })

const fund = '蚂蚁财富-合成成长混合A-买入'
/** What the current main version cannot tell apart. The dump in two-logins.test-helper.sql was made from these two files. */
export const rowsOfA = [
  ali('a-lunch', { amount: '20.00' }),
  ali('a-huabei', { amount: '30.00', method: '花呗', at: '2026-02-10 12:00:00' }),
  ali('a-salary', { amount: '900.00', type: '收入', party: '合成公司', text: '合成收款', direction: '收入', method: '余额', at: '2026-02-01 09:00:00' }),
  ali('a-fund', { amount: '100.00', type: '投资理财', party: '合成基金', text: fund, direction: '不计收支', at: '2026-02-03 10:00:00' }),
  ali('a-to-b', { amount: '66.00', type: '转账红包', party: '合成乙', text: '转账', method: '余额', at: '2026-03-08 09:00:00' }),
  ali('a-family', { amount: '8.80', type: '亲友代付', party: '合成超市', text: '亲情卡', at: '2026-03-09 18:00:00' }),
  ali('a-family-refund', { amount: '1.80', type: '退款', party: '合成超市', text: '退款-亲情卡', direction: '不计收支', status: '退款成功', at: '2026-03-10 18:00:00' }),
]
export const rowsOfB = [
  ali('b-lunch', { amount: '7.00' }),
  ali('b-open', { amount: '3.00', method: '', party: '合成书店', at: '2026-03-06 12:00:00' }),
  ali('b-huabei', { amount: '40.00', method: '花呗', at: '2026-02-11 12:00:00' }),
  ali('b-income', { amount: '500.00', type: '收入', party: '合成工厂', text: '合成收款', direction: '收入', method: '余额', at: '2026-02-02 09:00:00' }),
  ali('b-fund', { amount: '50.00', type: '投资理财', party: '合成基金', text: fund, direction: '不计收支', at: '2026-02-04 10:00:00' }),
  ali('b-from-a', { amount: '66.00', type: '转账红包', party: '合成甲', text: '转账', direction: '收入', method: '余额', at: '2026-03-08 09:00:02' }),
  ali('b-family', { amount: '8.80', type: '日用百货', party: '合成超市', text: '合成日用品', direction: '不计收支', method: '亲情卡(合成甲)', at: '2026-03-09 18:00:01' }),
  ali('b-family-refund', { amount: '1.80', type: '退款', party: '合成超市', text: '退款-合成日用品', direction: '不计收支', method: '亲情卡(合成甲)', status: '退款成功', at: '2026-03-10 18:00:00' }),
  ali('b-personal', { amount: '4.00', method: '账户余额(个人余额)' }),
  ali('b-credit', { amount: '11.00', method: '光大银行信用购' }),
  ali('b-credit-plain', { amount: '12.00', method: '信用购&合成立减金' }),
  ali('b-repay', { amount: '23.00', type: '信用借还', party: '信用购', text: '信用购自动还款', direction: '不计收支', status: '还款成功', method: '余额宝', at: '2026-03-20 08:00:00' }),
  ali('b-upgrade', { amount: '0.12', type: '投资理财', party: '网商银行', text: '余额升级服务收益发放', direction: '不计收支', method: '余额' }),
  ali('b-card-long', { amount: '13.00', method: '中国光大银行储蓄卡(1234)', party: '合成药店' }),
  ali('b-card-short', { amount: '14.00', method: '光大银行储蓄卡(1234)', party: '合成花店' }),
]

/** Takes the migrations since two_logins back, for tests that start from an older one. */
export const dropTwoLogins = `DROP TABLE login_markers; DROP TABLE login_people; ALTER TABLE import_batches DROP COLUMN waiting;
  ALTER TABLE accounts DROP COLUMN personId; ALTER TABLE accounts DROP COLUMN personChosen;
  ALTER TABLE dashboard_settings DROP COLUMN firstPerson; ALTER TABLE dashboard_settings DROP COLUMN secondPerson; ALTER TABLE dashboard_settings DROP COLUMN province;`
