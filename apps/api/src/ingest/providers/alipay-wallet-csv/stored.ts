// Written for version 1.0 of this ledger.
import { IntakeError } from '../../parser'
import type { StoredProvider } from '../stored'
import { headerAt, walletStatement } from '../wallet'

const columns = { type: '交易分类', description: '商品说明', amount: '金额', method: '收/付款方式', status: '交易状态', id: '交易订单号', merchantRef: '商家订单号' }

export default {
  id: 'alipay-wallet-csv', source: 'alipay', bank: '支付宝', product: 'wallet', name: '支付宝', kind: 'table',
  mail: { key: 'alipay', place: 2, env: 'ALIPAY', label: '支付宝', sender: 'service@mail.alipay.com', bill: { in: 'attached' }, names: /支付宝/ },
  detect({ rows, csv }) {
    if (!csv) return false
    if (headerAt(rows, columns) >= 0) return true
    if (rows.some(row => row[0] === '交易号' && row.includes('交易创建时间'))) throw new IntakeError('请从支付宝 App 导出交易流水证明，网页账单暂不支持')
    return false
  },
  read: ({ rows }) => walletStatement('alipay', rows, columns, { name: '姓名', account: '支付宝账[户号]' },
    (status, id) => status === '退款成功' ? /^(\d+)_R\d+$/.exec(id)?.[1] ?? '' : ''),
} satisfies StoredProvider<'table'>
