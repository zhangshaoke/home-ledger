import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pdf } from './parsers/cmb-debit.test-helper'
import type { Provider } from './providers/contract'
import type { StoredProvider } from './providers/stored'
import { builtUnpack } from './unpack.test-helper'

const built = builtUnpack()
afterAll(() => built.close())

test('a PDF of another bank is refused with the name of every card whose PDF has a folder', async () => {
  const providers = join(__dirname, 'providers')
  const names = { stored: [] as string[], provider: [] as string[] }
  // From the folders themselves, not from the generated list.
  for (const folder of readdirSync(providers).sort()) for (const kind of ['stored', 'provider'] as const) {
    if (!existsSync(join(providers, folder, `${kind}.ts`))) continue
    const { default: format } = await import(join(providers, folder, kind)) as { default: Provider | StoredProvider }
    const name = 'name' in format ? format.name : format.bank + (format.product === 'credit' ? '信用卡' : '储蓄卡')
    if (format.kind === 'pages' && !names[kind].includes(name)) names[kind].push(name)
  }
  const all = [...names.stored, ...names.provider]
  expect(all).toEqual(expect.arrayContaining(['广发储蓄卡', '招行储蓄卡', '农业银行储蓄卡', '中国银行储蓄卡', '中国银行信用卡', '交通银行储蓄卡']))
  const sentence = `目前 PDF 支持${all.slice(0, -1).join('、')}和${all.at(-1)}流水。`
  const foreign = [[[36, 800, '示例银行对账单']]] as Parameters<typeof pdf>[0]
  await expect(built.unpack('a.pdf', pdf(foreign))).rejects.toThrow(new Error(`暂不支持这种 PDF。${sentence}`))
  await expect(built.unpack('a.pdf', pdf(foreign, { scheme: 'aes-128', user: 'synthetic-secret' }), 'synthetic-secret'))
    .rejects.toThrow(new Error(`密码正确，PDF 已打开，但暂不支持这家银行的版式。${sentence}`))
})
