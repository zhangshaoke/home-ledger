import type { ImportBatch } from '@ledger/shared'

const errors: Record<string, string> = { 'Incorrect archive password': '解压密码不正确', 'Incorrect PDF password': 'PDF 打开密码不正确',
  'Unrecognized CMB daily mail': '「每日信用管家」的格式无法识别，一笔都没有导入。月账单导入后会补上这一天。' }

/** The words of a password form. A waiting PDF needs its own password, everything else that waits is a ZIP. */
export const passwordForm = (filename: string) => /\.pdf$/i.test(filename)
  ? { label: 'PDF 打开密码', submit: '打开并导入' } : { label: '解压密码', submit: '解压并导入' }
export const batchError = (error: string) => errors[error] ?? error
export const hasLockedPdf = (batch: ImportBatch) => batch.coverage.some(item => item.source === 'locked_pdf')
