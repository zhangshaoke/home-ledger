<div align="center">

<img src="docs/images/icon.png" width="88" alt="">

<h1>家庭账本</h1>

<p>用微信、支付宝和银行的账单，整理出一本只属于你家的账。</p>

<p>
  <a href="https://github.com/zhangshaoke/home-ledger/releases/latest"><img src="https://img.shields.io/github/v/release/zhangshaoke/home-ledger?label=release&color=2b5fae&labelColor=3b4252" alt="最新版本"></a>
  <a href="#安装"><img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Docker-2b5fae?labelColor=3b4252" alt="可在 macOS、Windows 和 Docker 上运行"></a>
  <a href="https://github.com/zhangshaoke/home-ledger/pkgs/container/home-ledger"><img src="https://img.shields.io/badge/image-amd64%20%7C%20arm64-2b5fae?labelColor=3b4252" alt="amd64 和 arm64 的 Docker 镜像"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b5fae?labelColor=3b4252" alt="MIT 许可"></a>
</p>

<p><a href="https://github.com/zhangshaoke/home-ledger/releases/latest">下载</a> · <a href="#文档">文档</a> · <a href="README.md">English</a></p>

<br>

<img src="docs/images/hero.webp" alt="电脑窗口和手机上的总览：净资产、收入、支出和结余"><br><sub>适用于中国大陆的账单。图中的数字全部是虚构的。</sub>

</div>

<br>

## 为什么用家庭账本

<table>
  <tr>
    <td width="50%" valign="top"><b>不用手工记账</b><br>账目来自你的账单，你只需要回答账本拿不准的问题。</td>
    <td width="50%" valign="top"><b>同一笔只算一次</b><br>微信付款和银行扣款会合并成一笔，转账和还款不算支出。</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>留在自己的设备上</b><br>账单和账目都由你保存，不用注册，也没有我们的服务器。</td>
    <td width="50%" valign="top"><b>没有 AI 也好用</b><br>AI 默认关闭，只有「问账本」需要它。</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><b>两个人合用</b><br>两个人共用一本账，每个账户都标着是谁的。</td>
    <td width="50%" valign="top"><b>不知道就说不知道</b><br>推算的数字会标明，缺数据时会说缺什么，不会替你猜。</td>
  </tr>
</table>

<br>

## 看看里面

### 所有收支，一张清单

上传账单，或让账本从邮箱自动收取。重复的会合并，每一笔都会分好类。猜错了改一次，同一个商户以后就照你的来。

<img src="docs/images/transactions.webp" alt="流水清单，有日期、商户、账户、类型、分类和金额"><br><sub>两个人的六笔流水。用亲情卡付的那笔由别人付款，等付款人的账单导入后才计入。两个人之间的转账不算支出。</sub>

### 看出哪里可以省

「可以优化的地方」会指出闲钱太多、某类支出变多、固定扣款涨价这样的问题。每一条都写着依据的数字和下一步。

<img src="docs/images/findings.webp" alt="两条建议和依据的数字"><br><sub>银行卡里的钱比六个月的支出还多，购物比平时多 41%。</sub>

### 不用表格，也能看清投资

基金和股票的价格自动更新。支付宝基金的持仓从账单里自动生成，其他的自己录入。

<img src="docs/images/investments.webp" alt="四只基金的份额、市值和收益"><br><sub>四只基金的类型、账户、份额、市值、持有收益和本月收益。</sub>

### 水电燃气每月大概多少

推算电费、水费、燃气费、话费和加油费每月大概多少。电费、燃气费和话费如果是先充值再用，余额用完之前会提醒你。

<img src="docs/images/utilities.webp" alt="电费和加油费的每月推算"><br><sub>电费每月约 ¥210，能看到现在在第几档。加油每月约 ¥130，旁边是当地今天的油价。</sub>

### 直接问账本

用中文提问，它会从你的账目里查出答案，并列出查了什么。需要你自己的 DeepSeek key。

<img src="docs/images/ask.webp" alt="一个问题，和带小表格的回答"><br><sub>上个月花最多的是居住缴费，¥4,200，占全部支出的 29.4%。</sub>

**还有：** 每天自动备份，页面适合手机（用 Docker 安装时），也可以让 Claude Code、Codex 等工具查账。不想再看到的流水可以收起来，余额和统计不变。[全部功能](docs/features.zh-CN.md)

<br>

## 谁能看，谁能改

你可以给家人一个单独的密码，只能看，不能改。只有在你打开「问账本」或为工具创建令牌之后，AI 才能查账。

|  | 你 | 家人 | AI<br>只看 | AI<br>修改 |
|---|:---:|:---:|:---:|:---:|
| 总览、净资产 | ✓ | ✓ | ✓ | ✓ |
| 流水和备注 | ✎ | ✓ | ✓ | ✎ |
| 隐藏的流水 | ✎ | – | – | – |
| 账户和余额 | ✎ | ✓ | ✓ | ✎ |
| 投资：市值和本月收益 | ✓ | ✓ | ✓ | ✓ |
| 投资：成本和累计收益 | ✓ | – | ✓ | ✓ |
| 持仓和交易记录 | ✎ | ✓ | ✓ | ✎ |
| 生活缴费 | ✎ | ✓ | ✓ | ✓ |
| 分类统计 | ✓ | ✓ | ✓ | ✓ |
| 分类规则、周期扣款 | ✎ | – | ✓ | ✎ |
| 可以优化的地方 | ✎ | – | ✓ | ✓ |
| 待处理 | ✎ | – | ✓ | ✎ |
| 导入账单 | ✎ | – | – | – |
| 设置、密码、邮箱、令牌 | ✎ | – | – | – |

✓ 能看 · ✎ 能看也能改 · – 不能看。「AI 只看」指「问账本」和拿到「只看」令牌的工具，「AI 修改」指拿到「可以修改」令牌的工具。

- 在「设置 → 家人登录」里设置家人的密码。更换或移除后，家人会立即退出。
- 要让家人在自己的设备上看，请用 Docker 安装。
- 隐藏的流水不再显示在页面上，但仍然算在支出和余额里。
- AI 看到的个人姓名会遮住，卡号最多四位。姓名靠规则识别，可能有遗漏。
- AI 工具不能填写账单密码，也不能回答账单是谁的。令牌可以随时撤销。

<br>

## 安装

### Mac

下载 [`mac-arm64.dmg`](https://github.com/zhangshaoke/home-ledger/releases/latest)（M 系列芯片）或 [`mac-x64.dmg`](https://github.com/zhangshaoke/home-ledger/releases/latest)（Intel 芯片）。需要 macOS 13 或更新。

应用没有签名，第一次打开会被系统拦下，[允许一次](docs/desktop.zh-CN.md#mac-第一次打开) 就可以。

### Windows

下载 [`win-x64.exe`](https://github.com/zhangshaoke/home-ledger/releases/latest)。需要 64 位的 Windows 10 或 11。

应用没有签名，系统会提醒，[按步骤继续](docs/desktop.zh-CN.md#windows-第一次打开) 就可以。打开了「智能应用控制」的电脑不能安装，请改用 Docker。

### Docker

装在 NAS 或家里的服务器上，全家都能用手机打开。新建一个文件夹，把 [`compose.yaml`](https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml) 下载到里面并启动：

```sh
curl -LO https://github.com/zhangshaoke/home-ledger/releases/latest/download/compose.yaml
docker compose up -d --wait
```

打开 `http://localhost:3000`，在 NAS 上是它的地址加端口 3000，然后马上设置密码。在这之前，能打开页面的人都可以设置它。[Docker 和 NAS](docs/docker.zh-CN.md)

### 第一次使用

1. 设置密码，至少 8 个字符。
2. 在「**导入**」里上传一份账单。
3. 在「**待处理**」里回答问题。
4. 在「**账户**」里填入今天的余额，信用卡填欠款。

以后每月导入一次，或打开 [自动收账单](docs/mailbox.zh-CN.md)。日期重叠也没关系。

<br>

## 隐私

所有内容都保存在你自己的设备上，没有统计，没有广告，也没有自动上报。基金和股票按代码查价格，不会发出你的金额。只有你自己打开 AI 功能或连接工具后，才会有内容发给 AI 服务。

**只在自己的电脑或家里的网络使用，不要放到公网上。**

<details>
<summary><b>所有会连接外部网络的情况</b></summary>

| 什么时候 | 连接谁 | 发出什么 |
|---|---|---|
| 有基金或股票持仓时，自动 | 东方财富；股票取不到时改用腾讯 | 基金或股票的**代码**，没有份额和金额 |
| 导入支付宝基金后，自动 | 东方财富 | 只下载公开的基金列表，在本机比对名称 |
| 选了省份时，每天一次 | 东方财富 | 只下载全国油价列表，请求里没有省份 |
| 设置了自动收账单 | 你自己的邮箱 | 只读取，不删除、不标记邮件 |
| 设置了邮件提醒 | 你自己的发信邮箱 | 提醒邮件 |
| 打开「DeepSeek 分类」，默认关闭 | DeepSeek | 待分类的**商户名**。不发金额、时间、备注、卡号，也不发个人转账和红包 |
| 打开「可以优化的地方」的 AI 建议，默认关闭 | DeepSeek | 编号、固定说明、类型和**比例**，没有金额和名称。打开前会显示完整内容 |
| 使用「问账本」，默认关闭 | DeepSeek | 你的问题、这次对话和查到的结果，**包括金额、商户、账户和基金名称**。个人姓名会遮住 |
| 用令牌连接了 AI 工具 | 你选择的 AI 工具 | 它查询的内容，包括金额和商户 |

姓名靠规则识别，可能有遗漏。不想让任何内容离开设备时，不要打开 DeepSeek，也不要创建令牌。

</details>

<br>

## 能读哪些账单

| 来源 | 文件 |
|---|---|
| 微信 | CSV、XLSX 或带密码的 ZIP |
| 支付宝 | CSV 或带密码的 ZIP |
| 招商银行信用卡 | 月账单或「每日信用管家」邮件，上传 EML 或从邮箱收取。也可以用 CSV \* |
| 招商银行储蓄卡 | PDF 或带密码的 ZIP。也可以用 CSV \* |
| 广发银行储蓄卡 | PDF，可以带密码 |
| 广发银行信用卡 \* | 银行不提供：用工具 bill-file-converter 的一个分支从银行的 PDF 转出的 CSV，见说明 |
| 工商银行储蓄卡、信用卡 \* | CSV |
| 农业银行储蓄卡 \* | PDF |
| 中国银行储蓄卡、信用卡 \* | PDF，可以带密码，也支持外币 |
| 建设银行储蓄卡 \* | XLS |
| 交通银行储蓄卡 \* | PDF，可以带密码 |
| 交通银行信用卡 \* | 每月的账单邮件，另存为 EML |
| 中信银行信用卡 \* | XLS |
| 浦发银行储蓄卡 \* | XLS |
| 兴业银行储蓄卡 \* | XLSX 或 XLS，人民币、港币和美元都可以 |
| 香港汇丰银行储蓄卡、信用卡 \* | CSV |
| 蒙特利尔银行（BMO）储蓄卡、信用卡 \* | CSV，只限加元 |
| 道明银行（TD）储蓄卡 \* | CSV，只限加元 |
| 京东、美团 \* | 账单 CSV，给已有的付款补上买了什么 |

\* **还没用真账单核对过。** 这些是按公开的格式说明写的，第一次导入后请核对笔数和金额。

[每一种怎么导出](docs/statements.zh-CN.md#怎样导出)。其他账户可以手工填写余额。

<br>

## 常见问题

<details>
<summary><b>忘记密码怎么办</b></summary>

账目不会丢。桌面版在图标的菜单里选「忘记密码…」，Docker 见 [重设密码](docs/docker.zh-CN.md#忘记密码)。

</details>

<details>
<summary><b>我的银行不在表里</b></summary>

新建一个账户，手工填写余额。微信和支付宝里用这张卡付的钱仍然会记录。

</details>

<details>
<summary><b>账单读不出来</b></summary>

请 [告诉我们](https://github.com/zhangshaoke/home-ledger/issues/new/choose)。**绝对不要上传真实账单或带真实数据的截图**，请发一份 [虚构样本](CONTRIBUTING.zh-CN.md#怎样做一份虚构样本)。

</details>

<details>
<summary><b>备份里有什么，怎么更新</b></summary>

每天凌晨 3 点自动备份，在同一个设备上保留 30 天。备份里是数据库，**不含原始账单、密码、邮箱授权码、DeepSeek key 和令牌**。它没有加密，复制出来的请放在安全的地方。[备份里有什么](docs/backup.zh-CN.md)

更新前先备份，数据会保留。更新：[桌面版](docs/desktop.zh-CN.md#更新)，[Docker](docs/docker.zh-CN.md#更新)。恢复：[桌面版](docs/desktop.zh-CN.md#备份和恢复)，[Docker](docs/docker.zh-CN.md#恢复)。

</details>

<details>
<summary><b>在外面能看吗</b></summary>

可以，用 Tailscale 这类工具接入家里的网络。不要做端口转发。[从外面访问](docs/docker.zh-CN.md#从外面访问)

</details>

<details>
<summary><b>没有 AI 怎么分类</b></summary>

依靠账单自带的分类、你的规则和关键词，都在本机完成。

</details>

<br>

## 使用前请知道

家庭账本为一个家庭设计，最多区分两个人的账户。它**不作任何保证**，账单格式也随时可能变化，重要的数字请以银行为准。页面上的分析**不构成投资、税务或法律建议**。这是个人开源项目，与支付宝、微信、任何银行、东方财富、腾讯和 DeepSeek 都没有关系。

## 文档

- **使用：** [功能说明](docs/features.zh-CN.md) · [账单说明](docs/statements.zh-CN.md) · [自动收账单](docs/mailbox.zh-CN.md) · [连接 AI 工具](docs/mcp.zh-CN.md)
- **安装和维护：** [桌面版](docs/desktop.zh-CN.md) · [Docker 和 NAS](docs/docker.zh-CN.md) · [备份](docs/backup.zh-CN.md)
- **参与：** [贡献](CONTRIBUTING.zh-CN.md) · [开发](docs/development.zh-CN.md) · [安全问题](SECURITY.zh-CN.md)

## 许可

[MIT](LICENSE)。安装包和镜像里的第三方软件使用各自的许可，全文随软件附带。
