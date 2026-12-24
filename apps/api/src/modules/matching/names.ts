export const merchant = (name: string) => name.normalize('NFKC').toLowerCase()
  .replace(/^(?:(?:微信支付|财付通|支付宝|云闪付|京东支付|抖音支付|美团支付|wechatpay|alipay)(?:[-*—_\s]+|(?=[\p{Script=Han}])))+/u, '')
  .replace(/^(?:退款|退货)[-*—_\s]+|[-*—_\s]*(?:退款|退货)$/u, '')
  .replace(/[^\p{L}\p{N}]/gu, '')
export const sameMerchant = (a: string, b: string) => a.length > 0 && b.length > 0 &&
  (a === b || Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)))
