const field = (name: string) => `<td>${name}</td>`
const tableRow = (cells: string[]) => `<tr>${cells.map(field).join('')}</tr>`
const labels = (currency: string) => [
  '', '交易日', '记账日', '交易摘要', currency === 'USD' ? '美元金额' : '人民币金额', '卡号末四位', '交易地', '交易地金额',
]

export function section(rows: string[][], currency = 'CNY', older = false) {
  const header = older ? '<img src="cid:synthetic-header">' : `<table>${tableRow(labels(currency))}</table>`
  return `<span id="loopBand2"><span id="loopHeader2">${header}</span><table>${rows.map(tableRow).join('')}</table></span>`
}

export function mail(body: string, date = '2026年1月信用卡账单', multipart = false) {
  const html = `<html><body><h1>招商银行${date}</h1>${body}</body></html>`
  const encoded = Buffer.from(html).toString('base64')
  const part = `Content-Type: text/html; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${encoded}\r\n`
  return Buffer.from(multipart
    ? `Subject: Synthetic\r\nContent-Type: multipart/related; boundary="synth"\r\n\r\n--synth\r\n${part}--synth\r\nContent-Type: image/png\r\n\r\nignored\r\n--synth--\r\n`
    : `Subject: Synthetic\r\n${part}`)
}

export const cardRow = ({
  date = '0123', posted, name = '示例商户', amount = '¥100.00', card = '8848', country = 'CN', original = '',
}: { date?: string; posted?: string; name?: string; amount?: string; card?: string; country?: string; original?: string } = {}) =>
  ['', date, posted ?? date, name, amount, card, country, original]

export function summary(values: string[], symbol = '¥') {
  return `<span id="fixBand13">${values.map(value => `<font>${symbol}${value}</font>`).join('')}</span>`
}

export type DailyRow = { time?: string; amount?: string; card?: string; type?: string; name?: string }

/** The daily mail with invented rows. Its layout follows what public readers of this mail expect. */
export function dailyMail(date: string, rows: DailyRow[], { subject = '每日信用管家', heading = `${date.replaceAll('-', '/')} 您的消费明细如下：`, footer = '' } = {}) {
  const cell = (text: string) => `<tr><td><font style="font-size:12px;">${text}</font></td></tr>`
  const html = `<html><head><title>每日信用管家</title><style>td { margin: 0 }</style></head><body>
    <span id="fixBand1">${cell('截至昨日最后一笔交易，您的额度和积分信息如下：')}${cell('￥&nbsp;12,345.67')}${cell('1,234')}${cell('可用额度')}${cell('积分余额')}</span>
    <span id="loopHeader1"><table>${cell(heading)}</table></span>
    ${rows.map(({ time = '12:00:00', amount = 'CNY 100.00', card = '8848', type = '消费', name = '示例商户' }) =>
    `<span id="fixBand4"><table><tr><td><span id="fixBand5"><table>${cell(time)}</table></span></td><td><span id="fixBand12"><table>${cell(amount.replace(' ', '&nbsp;'))}${cell(`尾号${card} ${type} ${name}`)}</table></span></td></tr></table></span>`).join('')}
    ${footer}${cell('(每日邮件)')}</body></html>`
  return Buffer.from(`From: "CMB" <card@example.invalid>\r\nSubject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(html).toString('base64')}\r\n`)
}
