import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { download } from './export'

const link = { href: '', download: '', click: vi.fn() }
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { createElement: () => link })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:books')
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); link.click.mockReset() })

it('hands the file of the server to the browser under its name, and lets go of it', async () => {
  const fetched = vi.fn(async () => new Response('; 合成账本', { headers: { 'content-disposition': 'attachment; filename="home-ledger-2026-03-31.beancount"' } }))
  vi.stubGlobal('fetch', fetched)
  await download()
  expect(fetched).toHaveBeenCalledWith('/api/export', expect.objectContaining({ cache: 'no-store' }))
  expect(await (vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob).text()).toBe('; 合成账本')
  expect(link).toMatchObject({ href: 'blob:books', download: 'home-ledger-2026-03-31.beancount' })
  expect(link.click).toHaveBeenCalledOnce()
  vi.runAllTimers()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:books')
})

it('saves no file when the server answers with an error', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: '出错了' }), { status: 500 })))
  await expect(download()).rejects.toThrow('出错了')
  expect(link.click).not.toHaveBeenCalled()
})
