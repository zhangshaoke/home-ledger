# Meituan (美团) payments, CSV

- **From:** the export of 账单 in the Meituan app, 美团交易账单明细. It is the file that double-entry-generator reads.
- **Layout:** notes on top with the user name, the period, the time of the export and the number of records, then eleven columns, newest first.
- **Proves:** `count`. The sums on top are not used.
- **What a row is:** detail for a payment that a wallet or a bank has. It counts by itself only if none of them has it, see [the guide](../README.md#shops).
- **Amount:** 实付金额, what was paid after vouchers. 订单金额 is only checked to be readable. A row that vouchers paid whole and a row without 交易成功时间 are no payment and are counted as skipped.
- **Refunds:** rows of their own with a number of their own. The purchase is the only earlier one with the same title, and the same amount if there are several. Otherwise the refund counts without its purchase.
- **美团月付** is a debt like 花呗, and 「主动还款」 its repayment. 美团余额 is an account of its own.
- **Unknown kinds** of a row, such as a withdrawal, wait in 待处理.
- **Identity:** time, both numbers, kind and title.

**Real statement:** none read yet. Column names and words come from double-entry-generator.
