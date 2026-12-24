import { csv, row } from '../../ingest/fixtures.test-helper'
import { cardRow, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'

/** shown: the owner's AI tools may see the name. sent: DeepSeek may be asked about it. */
type Case = { type: string; name: string; text?: string; income?: boolean; own?: boolean; shown: boolean; sent?: boolean; fund?: string }

/** Invented names for every kind of wallet row. */
export const wechatCases: Case[] = [
  ...['合成巷口杂货', '康师傅', '金合健康', '京东', '气球', '合成（成都）网络有限公司', '合成（安徽）商贸有限公', '合成布庄（温州）'].map(name => ({ type: '商户消费', name, shown: true, sent: true })),
  ...['李小红', '欧阳合成', '老周', '合成维修-陈小合', 'A吴小合', '阿合成·买买合'].map(name => ({ type: '商户消费', name, shown: false })),
  { type: '扫二维码付款', name: '合成早点摊', text: '收款方备注:二维码收款付款方留言:谢谢小合', shown: true },
  { type: '扫二维码付款', name: '陈小明', shown: false },
  { type: '转账', name: '快乐的合成', text: '转账备注:还合成的钱', shown: false },
  { type: '转账', name: '合成装修有限公司', text: '转账备注:合成尾款', shown: true },
  { type: '转账', name: '合成（常州）装修有限公司', shown: true },
  { type: '微信红包', name: '王大锤', shown: false },
  { type: '群收款', name: '合成饭搭子一号', shown: false },
  { type: 'AA收款', name: '合成饭搭子二号', shown: false },
  { type: '亲友代付', name: '合成亲友', shown: false },
  { type: '二维码收款', name: '合成路人甲', income: true, shown: false },
  { type: '零钱提现', name: '合成银行', own: true, shown: true },
]
export const alipayCases: Case[] = [
  { type: '其他', name: '合成网店专营', shown: true, sent: true }, { type: '其他', name: '合成（沈阳）科技有限公司', shown: true, sent: true },
  { type: '商业服务', name: '合成水果摊子', text: '收钱码收款', shown: true },
  { type: '商业服务', name: '张小合', text: '收钱码收款', shown: false },
  { type: '商业服务', name: '合成来客乙', text: '收钱码收款', income: true, shown: false },
  { type: '其他', name: '合成饭搭子三号', text: 'AA收款', shown: false },
  { type: '日用百货', name: '孙小合', shown: false },
  { type: '转账红包', name: '合*', text: '转账', shown: false },
  { type: '亲友代付', name: '合成亲戚', shown: false },
  { type: '投资理财', name: '蚂蚁财富-合成（成都）基金销售有限公司', text: '蚂蚁财富-合成沪深300指数A-买入', own: true, shown: true, fund: '合成沪深300指数A' },
  { type: '投资理财', name: '余额宝', text: '余额宝-自动转入', own: true, shown: true },
  { type: '信用借还', name: '花呗', text: '花呗主动还款', own: true, shown: true },
]
export const cardCases: Case[] = [
  { type: '', name: '支付宝-合成会员商店', shown: true, sent: true }, { type: '', name: '财付通-合成（江苏）贸易有限公司', shown: true, sent: true }, { type: '', name: '财付通-郑合成', shown: false },
]
export const allCases = [...wechatCases, ...alipayCases, ...cardCases]
const statuses: Record<string, string> = { 转账: '对方已收钱', 扫二维码付款: '已转账', 二维码收款: '已收钱', 零钱提现: '提现已到账' }

/** Every kind of row once a month in the given months, and one card statement. */
export function nameStatements(months: string[]): [string, Buffer][] {
  const wechat = months.flatMap(month => wechatCases.map(({ type, name, text = '/', income, own }, i) => row({
    id: `wx-${month}-${i}`, date: `${month}-${10 + i % 15} 08:${10 + i}:00`, kind: type, label: name, detail: text, amount: `${10 + i}.10`,
    direction: own ? '/' : income ? '收入' : '支出', method: own ? '招商银行(1234)' : '零钱', status: statuses[type] ?? '支付成功' })))
  const alipay = months.flatMap(month => alipayCases.map(({ type, name, text = '合成商品', income, own }, i) => [
    `${month}-${10 + i} 09:${10 + i}:00`, type, name, '', text, own ? '不计收支' : income ? '收入' : '支出', `${40 + i}.20`, own ? '招商银行储蓄卡(1234)' : '账户余额', '交易成功', `ali-${month}-${i}`, '', '']))
  const exportAt = '2026-12-01 12:00:00'
  return [['wechat.csv', csv(wechat, { exportAt })], ['alipay.csv', csv(alipay, { alipay: true, exportAt })],
    ['card.eml', mail(section(cardCases.map(({ name }, i) => cardRow({ name, amount: `¥${901 + i}.00` }))))]]
}
export const inventedYear = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`)
