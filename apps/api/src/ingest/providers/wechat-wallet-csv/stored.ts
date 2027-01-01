// Written for version 1.0 of this ledger.
import type { StoredProvider } from '../stored'
import { headerAt, walletStatement } from '../wallet'

const columns = { type: '交易类型', description: '商品', amount: '金额(元)', method: '支付方式', status: '当前状态', id: '交易单号', merchantRef: '商户单号' }

export default {
  id: 'wechat-wallet-csv', source: 'wechat', bank: '微信', product: 'wallet', name: '微信', kind: 'table',
  detect: ({ rows }) => headerAt(rows, columns) >= 0,
  read: ({ rows }) => walletStatement('wechat', rows, columns, { name: '微信昵称' }),
} satisfies StoredProvider<'table'>
