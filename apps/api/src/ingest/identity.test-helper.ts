// What version 1.0.0 stored for invented files of its six importers. This file and identity.test.ts run on that version as well:
// copy both beside its sources, build it, and run the test with IDENTITY_WRITE=<folder> to write the stored results again.
import Database from 'better-sqlite3'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { csv, exportTime, row, wechatHeader } from './fixtures.test-helper'
import { cgbPdf, type CgbRow } from './parsers/cgb-debit.test-helper'
import { cardRow, dailyMail, mail, section } from './parsers/cmb-credit.test-helper'
import { debitPdf, type DebitRow } from './parsers/cmb-debit.test-helper'
import { ali, alipayFile, headers } from './two-logins.test-helper'

export type File = [name: string, bytes: Buffer]
/** first is imported by version 1.0.0, second by this one. The second files have other bytes, old rows and new ones. */
export type Case = { first: File[]; second: File[]; /** rows that only the second files have */ fresh: number }

/** A workbook that is the same to the byte on every day and machine, which a library that writes its time into it does not give. */
async function workbook(rows: string[][]) {
  const cells = [[`导出时间：[${exportTime}]`], [`共${rows.length}笔记录`], wechatHeader, ...rows]
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const types = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const relation = (type: string, target: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relations}/${type}" Target="${target}"/></Relationships>`
  const files = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${types}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}.worksheet+xml"/></Types>`,
    '_rels/.rels': relation('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${relations}"><sheets><sheet name="1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relation('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetData>${cells.map((line, y) => `<row r="${y + 1}">${line.map((text, x) =>
      `<c r="${String.fromCharCode(65 + x)}${y + 1}" t="inlineStr"><is><t>${text}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`,
  }
  const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0, extendedTimestamp: false, lastModDate: new Date(2026, 0, 1) })
  for (const [name, text] of Object.entries(files)) await archive.add(name, new Uint8ArrayReader(Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + text)))
  return Buffer.from(await archive.close())
}

const wechatA = [
  row({ id: 'w-1', date: '2026-01-05 12:00:00', label: '示例面馆', amount: '20.00', method: '招商银行储蓄卡(5500)' }),
  row({ id: 'w-2', date: '2026-01-06 12:00:00', label: '示例书店', amount: '35.50', method: '招商银行信用卡(8848)' }),
  row({ id: '', date: '2026-01-07 08:00:00', label: '示例早点', amount: '6.00', method: '零钱' }),
  row({ id: '', date: '2026-01-07 08:00:00', label: '示例早点', amount: '6.00', method: '零钱' }),
  row({ id: 'w-3', date: '2026-01-08 09:00:00', kind: '零钱提现', label: '招商银行', detail: '/', direction: '/', amount: '300.00', method: '招商银行(5500)', status: '提现已到账', fee: '服务费¥0.30' }),
]
const wechatB = [
  row({ id: 'w-4', date: '2026-01-09 12:00:00', label: '示例水果', amount: '18.00', method: '零钱' }),
  row({ id: 'w-5', date: '2026-01-10 12:00:00', kind: '商户消费-退款', label: '示例书店', direction: '收入', amount: '5.50', method: '招商银行信用卡(8848)', status: '已全额退款' }),
]
const alipayA = [
  ali('a-1', { at: '2026-01-05 13:00:00', amount: '21.00', party: '示例奶茶', method: '招商银行信用卡(8848)' }),
  ali('a-2', { at: '2026-01-06 13:00:00', amount: '22.00', party: '示例超市', method: '花呗' }),
  ali('20260106000000000000000001', { at: '2026-01-06 14:00:00', amount: '50.00', party: '示例服饰', status: '交易关闭' }),
  ali('20260106000000000000000001_R1', { at: '2026-01-07 14:00:00', amount: '50.00', type: '退款', party: '示例服饰', text: '退款-示例', direction: '不计收支', status: '退款成功' }),
  ali('', { at: '2026-01-08 07:00:00', amount: '3.00', party: '示例公交' }),
  ali('', { at: '2026-01-08 07:00:00', amount: '3.00', party: '示例公交' }),
]
const alipayB = [ali('a-9', { at: '2026-01-12 13:00:00', amount: '23.00', party: '示例超市', method: '广发银行储蓄卡(7788)' })]
const alipayOther = [ali('b-1', { at: '2026-01-05 18:00:00', amount: '9.00', party: '示例药店' }), ali('', { at: '2026-01-08 07:00:00', amount: '3.00', party: '示例公交' })]
const card = [
  cardRow({ date: '0105', posted: '0106', name: '支付宝-示例奶茶', amount: '¥21.00', original: '21.00(CN)' }),
  cardRow({ date: '0108', posted: '0109', name: '示例加油站', amount: '¥200.00' }),
  cardRow({ date: '0108', posted: '0109', name: '示例加油站', amount: '¥200.00' }),
  cardRow({ date: '0110', posted: '0110', name: '示例停车', amount: '¥10.00', card: '1234' }),
  cardRow({ date: '0112', name: '掌上生活还款', amount: '¥-500.00' }),
  cardRow({ date: '0113', name: '示例商户退款', amount: '¥-30.00' }),
]
const abroad = section([cardRow({ date: '0111', posted: '0112', name: 'EXAMPLE SHOP', amount: '$12.34', country: 'US', original: '12.34' })], 'USD')
const debit: DebitRow[] = [
  { date: '2026-01-05', cents: -2_000, summary: '快捷支付', party: '财付通-示例面馆' },
  { date: '2026-01-08', cents: 29_970, summary: '银联代付', party: '财付通-零钱提现' },
  // Money there, back and there again: the first and the last row are equal in everything that is printed.
  { date: '2026-01-09', cents: -10_000, summary: '转账汇款', party: '测试甲 6225880011119999' },
  { date: '2026-01-09', cents: 10_000, summary: '汇入汇款', party: '测试乙' },
  { date: '2026-01-09', cents: -10_000, summary: '转账汇款', party: '测试甲 6225880011119999' },
  { date: '2026-01-12', cents: -50_000, summary: '信用卡自动还款', party: '' },
  { date: '2026-01-15', cents: 1_000_000, summary: '代发工资', party: '示例公司' },
  { date: '2026-01-20', cents: -300_000, summary: '贷款还款', party: ['示例银行客户', '零售贷款专户'] },
]
const debitLater: DebitRow[] = [{ date: '2026-01-21', cents: 321, summary: '账户结息', party: '' }, { date: '2026-01-25', cents: -7_700, summary: '大额存单存入', party: '招商银行' }]
const sum = (rows: { cents: number }[]) => rows.reduce((total, item) => total + item.cents, 0)
const at = (day: string, cents: number, summary: string, party = '', account = ''): CgbRow => ({ time: `2026-01-${day}`, cents, summary, party, account })
const cgb = [
  at('05 10:00:00', 300_000, '网银入账', '测试甲', '6214000012345500'), at('06 10:00:00', -1_200, '转账支出', '测试丙', '6225000011112222'),
  at('07 10:00:00', -800, '快捷支付', 'SAMPLE HOLDINGS LIMITED'), at('07 10:00:00', 800, '快捷退款', 'SAMPLE HOLDINGS LIMITED'), at('07 10:00:00', -800, '快捷支付', 'SAMPLE HOLDINGS LIMITED'),
  at('09 10:00:00', 123, '结息转入'),
]
const cgbLater = [at('12 13:00:10', -2_300, '快捷支付', '支付宝-示例超市'), at('14 10:00:00', -5_000, '贷款还款', '测试甲')]

const wechat: File = ['wechat.csv', csv(wechatA, { holder: headers.wa })]
const alipay: File = ['alipay.csv', alipayFile(alipayA, headers.a, '2026-02-01 08:00:00')]
const alipayTwo: File = ['alipay-b.csv', alipayFile(alipayOther, headers.b, '2026-02-01 09:00:00')]
const bill: File = ['bill.eml', mail(section(card) + abroad)]
const daily: File = ['cmb-daily.eml', dailyMail('2026-01-08', [{ time: '10:11:12', amount: 'CNY 200.00', name: '示例加油站' }, { time: '10:11:12', amount: 'CNY 200.00', name: '示例加油站' }, { time: '20:00:00', amount: 'CNY 7.00', name: '美团支付-示例外卖' }])]
const dailyTwo: File = ['cmb-daily.eml', dailyMail('2026-01-11', [{ time: '09:00:00', amount: 'USD 12.34', name: 'EXAMPLE SHOP' }])]
const cmbPdf: File = ['cmb.pdf', debitPdf(debit, { opening: 1_000_000, period: ['2026-01-01', '2026-01-20'] })]
const cgbFile: File = ['cgb.pdf', cgbPdf(cgb, { period: ['2026-01-01', '2026-01-10'] })]

export async function cases(): Promise<Record<string, Case>> {
  const wechatAgain: File = ['wechat.xlsx', await workbook([...wechatA.slice(1), ...wechatB])]
  const alipayAgain: File = ['again.csv', csv([...alipayA.slice(1), ...alipayB], { alipay: true, holder: headers.a, exportAt: '2026-02-02 08:00:00', encoding: 'gb18030', wrap: true })]
  const billAgain: File = ['cmb-statement.eml', mail(section(card) + abroad, undefined, true)]
  const debitAgain: File = ['流水.pdf', debitPdf([...debit.slice(2), ...debitLater], { opening: 1_000_000 + sum(debit.slice(0, 2)), period: ['2026-01-09', '2026-01-31'], perPage: 3 })]
  const cgbAgain: File = ['流水.pdf', cgbPdf([...cgb.slice(1), ...cgbLater], { opening: 1_000_000 + cgb[0].cents, period: ['2026-01-06', '2026-01-31'], perPage: 3, commas: true })]
  return {
    wechat: { first: [wechat], second: [wechatAgain], fresh: 2 },
    'wechat-two-logins': { first: [wechat, ['b.csv', csv([row({ id: 'w-b', date: '2026-01-05 12:00:00', label: '示例面馆', amount: '20.00', method: '零钱' })], { holder: headers.wb })]], second: [wechatAgain], fresh: 2 },
    alipay: { first: [alipay], second: [alipayAgain], fresh: 1 },
    'alipay-two-logins': { first: [alipay, alipayTwo], second: [alipayAgain, ['b2.csv', alipayFile(alipayOther, headers.b, '2026-02-03 09:00:00')]], fresh: 1 },
    'cmb-credit': { first: [bill], second: [billAgain], fresh: 0 },
    // The bill is there first, then the daily mail again with other bytes, and the other way round.
    'cmb-daily-confirmed': { first: [daily, dailyTwo], second: [billAgain, ['forwarded.eml', dailyMail('2026-01-11', [{ time: '09:00:00', amount: 'USD 12.34', name: 'EXAMPLE SHOP' }], { subject: 'Fwd: 每日信用管家' })]], fresh: 4 },
    'cmb-debit': { first: [cmbPdf], second: [debitAgain], fresh: debitLater.length },
    'cgb-debit': { first: [cgbFile], second: [cgbAgain], fresh: cgbLater.length },
    everything: { first: [cmbPdf, alipay, daily, cgbFile, wechat, alipayTwo, bill], second: [cgbAgain, wechatAgain, dailyTwo, debitAgain, billAgain, alipayAgain], fresh: 2 + 1 + 2 + 2 },
  }
}

const tables = ['accounts', 'import_batches', 'login_markers', 'login_people', 'source_records', 'observations', 'transactions', 'postings', 'match_decisions', 'balance_snapshots'] as const
export type Dump = Record<typeof tables[number], Record<string, unknown>[]>
const times = new Set(['createdAt', 'completedAt'])
/** What versions after 1.0.0 write beside the same rows. */
const later = ['provider', 'spans']

/** The stored rows, without the time of the import and with a number for every random id. */
export function dump(file: string): Dump {
  const db = new Database(file, { readonly: true })
  try {
    const rows = Object.fromEntries(tables.map(name => [name, db.prepare(`SELECT * FROM ${name}`).all() as Record<string, unknown>[]])) as Dump
    const moments = [...new Set(tables.flatMap(name => rows[name].flatMap(row => [...times].flatMap(key => row[key] ? [String(row[key])] : []))))].sort()
    for (const row of tables.flatMap(name => rows[name])) for (const key of times) {
      if (row[key]) row[key] = new Date(Date.UTC(2026, 1, 2) + moments.indexOf(String(row[key])) * 1000).toISOString().replace('Z', '+00:00')
    }
    for (const batch of rows.import_batches) {
      if (batch.coverage) batch.coverage = JSON.stringify((JSON.parse(String(batch.coverage)) as Record<string, unknown>[]).map(item => Object.fromEntries(Object.entries(item).filter(([key]) => !later.includes(key)))))
    }
    const names = new Map<string, string>()
    const content = ({ id, ...rest }: Record<string, unknown>) => JSON.stringify(rest) + (String(id).startsWith('c') ? '' : id)
    for (const { id } of [...rows.postings].sort((a, b) => content(a) < content(b) ? -1 : 1)) {
      const random = /c[a-z0-9]{24}$/.exec(String(id))?.[0]
      if (random && !names.has(random)) names.set(random, `posting-${names.size + 1}`)
    }
    const text = JSON.stringify(rows).replace(/(?<![a-z0-9])c[a-z0-9]{24}(?![a-z0-9])/g, id => names.get(id) ?? id)
    const result = JSON.parse(text) as Dump
    for (const name of tables) result[name].sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)
    return result
  } finally {
    db.close()
  }
}

/** Puts stored rows into an empty database, where the numbered ids look random again. */
export function restore(file: string, numbered: Dump) {
  const stored = JSON.parse(JSON.stringify(numbered).replace(/posting-(\d+)/g, (_, number: string) => 'c' + number.padStart(24, '0'))) as Dump
  const db = new Database(file)
  try {
    db.pragma('foreign_keys = OFF')
    db.transaction(() => {
      for (const name of tables) for (const row of stored[name]) {
        const keys = Object.keys(row)
        db.prepare(`INSERT INTO ${name} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map(key => row[key]))
      }
    })()
    if ((db.pragma('foreign_key_check') as unknown[]).length) throw new Error('The stored rows do not fit together')
  } finally {
    db.close()
  }
}

/** One row on each line, so that a change can be read. */
export const print = (stored: Dump) => `{\n${tables.map(name => `"${name}": [${stored[name].map(row => `\n  ${JSON.stringify(row)}`).join(',')}]`).join(',\n')}\n}\n`
