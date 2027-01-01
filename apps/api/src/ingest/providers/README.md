# Adding a bank

One format of one bank is one folder here. You write five files in it and change nothing outside of it. The contract is in [`contract.ts`](contract.ts). Two folders to copy from: [`icbc-debit-csv-2`](icbc-debit-csv-2) proves every row, [`citic-credit-xls`](citic-credit-xls) proves nothing.

| File | Content |
|---|---|
| `provider.ts` | The format. Default export, with `tableProvider()` for anything with one table |
| `sample.test-helper.ts` | An invented statement, built by code. Default export `satisfies Sample` |
| `expected.json` | What the sample has to give. The test writes it once, and you read every line |
| `README.md` | Where the file comes from, what it prints and proves, what is refused |
| `provider.test.ts` | Only if the format has something that the common test cannot know |

```sh
pnpm generate                                     # lists the folders in generated/list.ts, which is not in git
cd apps/api
node --experimental-vm-modules node_modules/jest/bin/jest.js src/ingest/providers     # seconds. A PDF needs `pnpm build` first
```

## Rules

1. **No real data**, not even redacted, and no sample file of another project. Names like 示例商户 and 测试甲, card numbers like `1234****9876`.
2. **All or nothing.** What you do not know is an error: throw `new Reject('…')` from `contract.ts`, in simple Chinese. Never skip a row silently, never guess a currency or a sign. `tableProvider` adds the line. A message never repeats an amount, name or number.
3. **Import only** `../contract`, `../pages`, `../table` and `../values`. A provider has no disk, network, database, password, clock or account of the owner.
4. **Names taken from another project:** keep its notice. For double-entry-generator, copy the two lines at the top of `icbc-debit-csv-2/provider.ts`, with your `pkg/provider/…`. Write the code yourself. Another project needs a file in `third-party/`, which `scripts/notices.mjs` adds to the notices. `pnpm test:scripts` checks that the top of every `provider.ts` names such a file.

## Names

The folder is `<code>-<product>-<file>`, with `-2` and so on for a later format: `icbc-debit-csv-2`. It is the `id`. `code` and `product` name the source of every stored row (`icbc_debit`), so **neither ever changes**, and all formats of one account share them. `bank` is the short name that the wallets print, without 中国. That is how a payment in WeChat finds its card.

| `code` | `bank` | `code` | `bank` | `code` | `bank` |
|---|---|---|---|---|---|
| `icbc` | 工商银行 | `boc` | 中国银行 | `spdb` | 浦发银行 |
| `ccb` | 建设银行 | `bocom` | 交通银行 | `cib` | 兴业银行 |
| `abc` | 农业银行 | `citic` | 中信银行 | `cgb` | 广发银行 |
| `cmb` | 招商银行 | `cmbc` | 民生银行 | `ceb` | 光大银行 |
| `hsbchk` | 香港汇丰银行 | `bmo` | 蒙特利尔银行 | `td` | 道明银行 |

Six folders have a `stored.ts` instead of `provider.ts`: WeChat, Alipay and the formats of 招商银行 and 广发银行 that version 1.0 read. Their rows are in books that exist, so they make them by themselves as before (see [`stored.ts`](stored.ts)), and `identity.test.ts` compares them with the rows of 1.0.0. Do not copy from them. They also say how the mailbox knows their bills (`mail`). A new format of these banks is a normal folder with their `code`.

Products: `debit`, `credit` and [`shop`](#shops) are booked. `wallet`, `broker` and `exchange` have their name in the contract, but a file of them is refused until their step is built.

## Which files arrive

| `kind` | From | What you get |
|---|---|---|
| `table` | CSV, XLSX, XLS | `rows`: trimmed cells. UTF-8 and GB18030 are decoded. An XLS can be an old workbook or a text with tabs or commas. Exactly one sheet may have content |
| `pages` | PDF, also with a password | For every page `items` (text with `x`, `y` from the bottom left, `width`) and `lines` (flat lines) |
| `mail` | EML with one HTML part | `subject`, `text` (one line for each piece), `rows` (the cells of every innermost table row) |

Limits apply before you see anything: 8 MB, 32 MB unpacked, 20,000 rows, 15 seconds. Numbers of a workbook arrive as `1234.5`, days as `2026-01-31 00:00:00`, which `moment()` reads. HTML with the ending XLS is refused.

**Exactly one provider may know a file.** `detect` looks at column names and title. If two agree, nothing is imported.

## `tableProvider()`

- `columns` are **all** columns of the file, in any order. One more or one less is another format, and needs another folder. `optional` is for columns that files of the same format sometimes leave out.
- `title` has to match the text above the table. For a mail it is matched against the subject and the whole text. Use it when another product of the bank has the same columns.
- `row(cell, top, line)` returns a `Row`, or a text with the reason if the line is no payment, such as a failed one. `cell('余额')` reads by column name. `top` is what stands above the table, as `rows` and `text`.
- `footer(cell, cells)` returns true for a line that ends the table, or its totals. After it, only empty lines and further footer lines may follow.
- `printed(top)` returns `period`, `exportedAt`, `count` and `holder`, as far as the file prints them above the table.

For a layout with several tables, or for pages, write `kind`, `detect` and `parse` yourself and return `Parsed`. For a table or a mail, `rows`, `excluded` and `frame` together have to name **every line exactly once**. For a PDF, number the rows from 1 in the order in which they are printed, also the excluded ones, and throw for every piece of text in the area of the table that you cannot place.

`values.ts` has `money`, `inOut` (two columns), `day` and `moment` (name the order if it is not year, month, day), `clock`, `currency`, `lastFour`, `maskNumbers`, `addDays`. All of them throw when they are not sure. Do not write your own.

## Tables in a PDF

[`pages.ts`](pages.ts) puts the pieces of text into rows and columns. `Layout` says how the bank draws: the names of the columns, whether cells stand below the beginning or the middle of them, whether a cell with several lines stands around its row or begins there, and what the first cell of a row looks like.

- `titled(doc, title)` is enough for `detect`.
- `readTables(doc, layout)` reads a table that goes on over all pages, `readTable(items, layout, names)` one part of a page. Both give `rows`, what stands `top`, and what you called `outside`.
- `rowsOf(rows, layout, row)` works like `row` of `tableProvider()` and adds the numbers of the rows.
- `printedAt(top, /户名[:：](.+)/)` finds what stands behind a label, without spaces.

Every piece of text has to find its place, or the file is refused. So list in `outside` and `heading` only what the bank really prints there. Rows are told apart by the order in which the file draws them, and the place of each cell has to agree with it.

## A row

- `cents`: **above zero when the account has more or owes less.** Most card bills print it the other way round.
- `currency` is that of the account. What the shop charged abroad goes into `original`, with the same sign. An account can be in `CNY`, and a credit card in `USD`. For any other currency, list it in `currencies`, and only if the file proves it. Anything else is refused. Each currency of a card becomes an account of its own, such as `bank:兴业银行:1357:HKD`. If the file prints no currency at all, say in the README of the folder as what it is read.
- `date` is the day of the payment. `postedAt` is the day on which a card bill counts it. Fill it whenever it is printed.
- `account`: the last four digits of this card, `''` if the file prints none. Never take them from somewhere else, such as the name of the file. The upload then waits with the question 「这是哪张卡的账单？」, books nothing, and is read again with the answer, so that `account` is in the identity as in every other format.
- `balance`: after this row, a debt below zero. In all rows or in none.
- `text.party` is the shop, not the payment company. Leave numbers and the name of the owner as printed: with `holder` set, the name becomes 本人, and long numbers keep four digits.

## Shops

A file of 京东 or 美团 lists what was bought. The money went through a wallet or a bank, so most rows are in the books already. Copy from [`jd-shop-csv`](jd-shop-csv). `code` and `bank` are the shop: `jd` 京东, `meituan` 美团. What is different in a row:

- `account` is always `''`, and nobody is asked for a card. `paid` is how it was paid, **as printed**: 京东白条, 微信支付, 工商银行储蓄卡(9876). It may not be empty.
- `order` is the number of the order. It is stored and shown. A refund with the same number belongs to this purchase. Without one, the only earlier purchase of the same goods is taken.
- `refunded` is a remark beside a purchase that money came back. It is shown, never booked. The refund has to be a row.
- `text.party` is the seller, `text.note` the goods.
- Roles: `purchase`, `refund`, `interest`, `card-repayment` for what the shop itself lends, and `unknown`, which waits in 待处理 and does not count.

`ingest/shops.ts` says which accounts a shop has (白条 and 月付 are debts) and by which names wallets and banks print it. A new shop needs its lines there. After every import, `modules/matching/shops.ts` decides anew for each row, so the order of the files does not matter:

1. There is a payment of the same kind and amount, from the same account or through the same wallet, under the name of the shop or the seller, from one day before to three days after (a refund: fifteen). The row joins it. One row takes one payment, the closest first. The payment stays what is shown, with its category, note and matches, and gets the goods and the order.
2. There is one that could be it: at this shop but for another amount, as with an order paid in two parts, or for the same amount under a name that says nothing. The row does not count and waits in 待处理 with 是另一笔 / 是同一笔. So does the refund of such a purchase. After 是另一笔 the row counts and is never joined unasked with a payment that was in the books then. If a later file names the shop for one of them, 待处理 asks once more, and the second answer is lasting.
3. Otherwise the row is a payment of its own, until the file of the wallet or the bank arrives.

The repayment of 白条 or 月付 makes the payment of the bank a transfer to this debt.

## Proofs

`proves` lists what **every** file of the format prints. A file without it is refused, and whatever else is printed is checked too.

| Proof | Check |
|---|---|
| `balance` | Each balance follows from the one before, for each account. Oldest or newest first, both are found. The amount of the oldest row has no balance before it, and a missing row at either end leaves no gap |
| `totals` | `in` and `out` are the sums of the rows, for each currency |
| `count` | `count` is the number of rows, with the excluded ones |

If there is nothing to check, `proves` is `[]`. The file is imported, and the page says that a missing row cannot be noticed. Never invent a proof from your own sums.

## Identity

`identity(row)` is what tells a row from others of the same account, day, amount and currency. A wrong one books payments twice, and it **cannot be changed once somebody has imported a file**.

- A number that the bank prints for each payment is enough: `[row.number]`. But only if every format of the product prints it.
- Otherwise the balance and the texts.
- Only what **every** format of this bank and product prints, in the same order and the same words. Compare with the other folders of the bank first. Never the line, the file or the format.
- Spaces, full width and long numbers are evened out for you, and equal rows of one day are counted.

Two formats often share too little, such as the PDF and the CSV of `cmb_debit`. Then their rows have different identities, and the ledger uses this rule by itself, in both orders:

- A day that the first file covers **completely** is not booked again. The import record shows how many rows that were, and how many of them are not in the books.
- On a day that it may cover only partly, rows are paired one to one with booked rows of the same day, direction, amount and currency: by balance, otherwise by name. A row without a partner is booked. An unclear one waits in 待处理.
- With a printed `period`, its first day is complete, and its last one if `exportedAt` is later. Without a period, the first and the last day are not. So return both whenever they are printed.
- The owner can let the later file take the place of the first one on the days that it covers completely (see [`replace.ts`](../replace.ts)). Nothing in your folder is needed for it.
- A credit card counts by `postedAt`. If one of the formats does not print it, seven days at each end count as incomplete.
- A credit card bill can have a supplementary card. If one of the formats prints no card, the owner names one for all its rows. A row whose equal is on another card then waits in 待处理, in both orders. Letting one file take the place of the other leaves these rows as they are, with their question.

## Role

`role(row)` says what the words of the bank mean. The list is in `contract.ts`. It never names an account or a category. `unknown` is a good answer: the ledger then asks or sorts by name. A role that contradicts the direction becomes `unknown`.

- `wallet` needs 支付宝, 财付通 or 微信支付 in `party`, `type` or `note`. The payment is then merged with the file of the wallet. For money that comes back, use `refund`. A withdrawal to the card is `wallet` with money in.
- `card-repayment` only if it is a card of this same bank, `other-repayment` if not or if it does not say.
- `person` if a private person may stand on the other side. Such names stay on the machine.
- Check refunds before payments, and repayments before wallets.

## The sample

A file without a card number needs nothing special: the common test answers the question.

`cells(from, to)` builds the file for the payments of these days. Balances continue and totals fit, as if somebody had downloaded two periods. Include two equal payments on one day, money back, every sign, a foreign payment, and each role that the format can have. Use the order, the empty lines, the dashes and the padding of the real format. `amounts` are the columns that the proofs protect. If the file prints no column names, `columns` says what stands where. `write` draws the cells for a PDF or a mail: [`pdf()`](../parsers/cmb-debit.test-helper.ts) makes one from text and places. There, the rows have to follow the column names directly. `rejects` are broken files that only your format can have.

The common test then checks by itself: exactly one provider knows the file, `expected.json`, a further title line, a column renamed, missing or added, every row removed, repeated, cut, unreadable or changed by one digit, that you import only these files, no long numbers, the books to the cent, and overlapping files in both orders.

Break your own code once (swap a sign, drop a check, leave a field out of the identity) and see that a test fails.

## A real statement

Until somebody has read a real one, the page says 「还没用真账单核对过」. The owner of a statement can check it on their own machine. Nothing is stored, and only counts are printed, no name, day, amount or text:

```sh
pnpm build
pnpm --filter @ledger/api check-statement ~/Downloads/statement.csv
```

If the counts are right, set `confirmed: '2027-02'` and write in the README of the folder which kind of account it was. Nobody sends the file to anybody.

## A change in the engine or in a `stored.ts`

The owner of books can see on their own machine that a new version reads every file as the old one did. It reads the stored originals with both and prints counts only. `DATA_DIR` has `ledger.db` and `originals`, so a copy from a backup is enough. Files with a password are counted as not checked.

```sh
pnpm build                                        # in both checkouts
pnpm --filter @ledger/api compare-originals DATA_DIR OLD_CHECKOUT
```

## Before you hand it over

`pnpm typecheck`, `pnpm lint`, the tests above, and `node scripts/check-public.mjs .` in a clean copy. The lists in the import page, `README.md` and `docs/statements.md` are changed once for a release, not in your folder.
