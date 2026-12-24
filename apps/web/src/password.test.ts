import { expect, it } from 'vitest'
import { batchError, passwordForm } from './password'

it('names the password that a waiting file needs', () => {
  expect(passwordForm('流水.PDF').label).toBe('PDF 打开密码')
  expect(passwordForm('流水.pdf.zip').label).toBe('解压密码')
  expect(batchError('Incorrect PDF password')).toBe('PDF 打开密码不正确')
  expect(batchError('招行流水的说明')).toBe('招行流水的说明')
})
