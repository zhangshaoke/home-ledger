# JD (京东) orders, CSV

- **From:** the export of 账单 in the JD app, 京东交易流水. It is the file that double-entry-generator reads.
- **Layout:** notes on top with the account name, the day of the request, the period and the number of records, then eleven columns, newest first.
- **Proves:** `count`. The sums on top are not used: JD says itself that they can differ, and it takes refunds off the money out.
- **What a row is:** detail for a payment that a wallet or a bank has. It counts by itself only if none of them has it, see [the guide](../README.md#shops).
- **Refunds:** 「131.77(已退款89.84)」 is a remark on the purchase and is only shown. The refund has a row of its own, 「退款-…」, and that one is booked. So a purchase counts with its full amount, also with 「(已全额退款)」. If the file ends before the day of the refund, only the remark tells of it.
- **不计收支:** a purchase that came back whole, a refund, a repayment of 京东白条, or 先享后付, which is not paid yet and gets a row when it is. Anything else waits in 待处理, such as money moved to 京东小金库.
- **Not imported:** orders that were closed or not paid, 先享后付, and amounts of zero. They are counted as skipped. A state that nobody knows refuses the file.
- **Way of payment:** 京东白条 is a debt like 花呗. 钱包余额 and 小金库零用钱 are accounts of their own. A card has its last four digits. 「微信-招商银行信用卡」 has none, so without the file of the wallet or the bank the account is asked.
- **Identity:** time, both numbers and the goods.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
