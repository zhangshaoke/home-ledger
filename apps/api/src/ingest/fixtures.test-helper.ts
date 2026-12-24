import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import ExcelJS from 'exceljs'
import iconv from 'iconv-lite'

export const wechatHeader = ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '支付方式', '当前状态', '交易单号', '商户单号', '备注']
export const alipayHeader = ['交易时间', '交易分类', '交易对方', '对方账号', '商品说明', '收/支', '金额', '收/付款方式', '交易状态', '交易订单号', '商家订单号', '备注']
export const exportTime = '2026-02-01 12:00:00'
type Wechat = { date?: string; kind?: string; label?: string; detail?: string; direction?: string; amount?: string; method?: string; status?: string; id?: string; ref?: string; fee?: string }

export const row = (input: Wechat = {}) => {
  const { date = '2026-01-23 19:30:00', kind = '商户消费', label = '示例商户', detail = '测试账单',
    direction = '支出', amount = '12.34', method = '招商银行信用卡(8848)', status = '支付成功', id = 'test-1', ref = '', fee = '' } = input
  return [date, kind, label, detail, direction, amount, method, status, id, ref, fee]
}

export function csv(rows: string[][], options: { exportAt?: string; count?: number; alipay?: boolean; encoding?: string; wrap?: boolean; holder?: string[] } = {}) {
  const { exportAt = exportTime, count = rows.length, alipay, encoding = 'utf8', wrap, holder = [] } = options
  const serialize = (value: string) => wrap ? `"${value.replaceAll('"', '""')}"` : value
  return iconv.encode([
    [alipay ? '支付宝交易记录明细' : '微信支付账单明细'],
    ...holder.map(line => [line]),
    [`导出时间：[${exportAt}]`],
    [`共${count}笔记录`],
    alipay ? alipayHeader : wechatHeader,
    ...rows,
  ].map(line => line.map(serialize).join(',')).join('\r\n'), encoding)
}

export async function xlsx(rows: string[][]) {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('合成账单')
  sheet.addRows([[`导出时间：[${exportTime}]`], [`共${rows.length}笔记录`], wechatHeader, ...rows])
  return Buffer.from(await book.xlsx.writeBuffer())
}

export async function zip(files: { name: string; bytes: Uint8Array }[], password?: string, zipCrypto = false) {
  const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  for (const { name, bytes } of files) await archive.add(name, new Uint8ArrayReader(bytes), { password, zipCrypto })
  return Buffer.from(await archive.close())
}
