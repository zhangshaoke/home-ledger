export const paymentPrefix = '支付宝|财付通|微信支付|京东支付|抖音支付|美团支付|云闪付'
const prefixes = new RegExp(`^(?:(?:${paymentPrefix})[-*—_]*)+`, 'u')

const surnames = new Set(`赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊惠甄曲家封芮储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾沙乜养鞠须丰巢关蒯相查荆红游竺权逯盖益桓公肖闫佟岳帅缑亢况郈琴归海晋楚法汝鄢涂钦付邸覃凃逢楼仝苑代么邝尧迟占揭晃鹿冼仉佘佟牟`)
const compound = '欧阳|司马|上官|诸葛|东方|皇甫|尉迟|公孙|慕容|令狐|司徒|长孙|宇文|夏侯|轩辕|端木|南宫|西门|独孤|公羊|澹台|淳于|单于|太史|申屠|仲孙|钟离|闾丘|司空|百里|东郭|呼延|第五|拓跋|万俟|赫连|完颜|纳兰|叶赫|那拉'
const compoundName = new RegExp(`^(?:${compound})\\p{Script=Han}{1,2}$`, 'u')
/** Names of shops, places and services that begin with a surname. Real persons have none of them. */
const known = new Set(('京东 淘宝 天猫 美团 拼多多 抖音 携程 苏泊尔 苏宁 苏宁易购 海底捞 海尔 海信 华为 华润 万达 万科 方太 安踏 安居客 麦当劳 康师傅 金拱门 金山 金蝶 周大福 周生生 周黑鸭 王老吉 江小白 钱大妈 鲍师傅 屈臣氏 ' +
  '罗森 全家 家乐福 古茗 和府捞面 米家 小米 米哈游 高德 高铁 单车 曹操出行 平安 申通 广发 余额宝 花呗 白条 应用宝 时代 谷歌 顾家 王府井 石化 雷蛇 沙县 沙县小吃 乐刻 东方财富').split(' '))
/**
 * Provinces, cities and districts that begin with a surname, from north to south. Do not add a place that can be the name of a person,
 * such as 江南: the name would be sent to DeepSeek. With its suffix, as in 江南区, a place is known without this list.
 */
const places = new Set(('安徽 江苏 江西 山东 山西 广东 广西 海南 云南 甘肃 宁夏 吉林 ' +
  '石景山 房山 通州 昌平 平谷 石家庄 唐山 秦皇岛 邢台 张家口 衡水 ' +
  '晋城 晋中 吕梁 包头 乌海 通辽 沈阳 通化 白山 松原 白城 ' +
  '齐齐哈尔 双鸭山 伊春 ' +
  '黄浦 徐汇 杨浦 闵行 浦东 金山 松江 张江 徐州 常州 苏州 连云港 宿迁 江宁 吴中 相城 吴江 常熟 张家港 江阴 ' +
  '杭州 宁波 温州 金华 余杭 萧山 富阳 江干 钱塘 余姚 海曙 江北 海宁 ' +
  '马鞍山 安庆 黄山 宿州 池州 宣城 龙岩 宁德 景德镇 吉安 东营 ' +
  '郑州 平顶山 安阳 焦作 濮阳 许昌 周口 武汉 黄石 鄂州 荆门 荆州 黄冈 咸宁 ' +
  '衡阳 邵阳 岳阳 常德 张家界 益阳 怀化 娄底 ' +
  '广州 韶关 江门 湛江 惠州 梅州 东莞 揭阳 云浮 海珠 黄埔 花都 从化 罗湖 龙华 柳州 桂林 钦州 贺州 海口 ' +
  '成都 广元 乐山 广安 巴中 安顺 毕节 曲靖 楚雄 红河 文山 ' +
  '咸阳 安康 金昌 白银 武威 张掖 平凉 石嘴山 吴忠 乌鲁木齐').split(' '))
const business = /(?:店|馆|铺|厅|局|厂|站|院|吧|餐|公司|银行|集团|酒店|超市|体育|健康|科技|文化|旅行|出行|基金|证券|保险|外卖|火腿|市|县|区)$/u

const way = /^\s*(支付宝|财付通|云闪付|\p{Script=Han}{2,4}支付)\s*[-－—_]+\s*(?=[^\s\-－—_])/u
const device = /(?<=\S)\s*[-－—_]\s*((?:Apple|Huawei|Honor|Samsung|Xiaomi|Mi|OPPO|vivo|Google|Garmin)\s*Pay|云闪付|\p{Script=Han}{2,4}支付)(?:\s*[:：]\s*[*•xX]*\d+)?\s*$/iu
const numbered = /(?<=\S)\s*[-－—_]\s*([^-－—_:：]{1,24}?)\s*[:：]\s*[*•xX]*\d{4}\s*$/u

/** The merchant alone, and the wallet or device that the daily card mail writes around it. The number of the device is dropped. */
export function payee(text: string): { name: string; method: string | null } {
  const methods: string[] = []
  let name = text.trim()
  for (let found; (found = way.exec(name));) {
    methods.push(found[1])
    name = name.slice(found[0].length)
  }
  for (let found; (found = device.exec(name) ?? numbered.exec(name));) {
    methods.push(found[1].trim())
    name = name.slice(0, found.index).trimEnd()
  }
  return { name: name.replace(/(pay)\s*[:：]\s*[*•xX]*\d{4}$/i, '$1'), method: methods[0] ?? null }
}

/** The name behind the payment service that a card statement prints before it. */
export const withoutPrefix = (name: string) => name.normalize('NFKC').trim().replace(prefixes, '')

function looksLikePerson(text: string) {
  const name = text.replace(/[^\p{L}·•・]/gu, '').replace(/^a+(?=\p{Script=Han})/iu, '')
  if (/^\p{Script=Han}+[·•・]\p{Script=Han}+$/u.test(name)) return true
  if (!/^\p{Script=Han}{2,4}$/u.test(name) || known.has(name) || places.has(name) || business.test(name)) return false
  if (compoundName.test(name)) return true
  const [first, second, ...rest] = name
  if (rest.length < 2) return surnames.has(first) || !rest.length && /[小老]/.test(first) && surnames.has(second)
  // Some persons carry the names of both parents.
  return surnames.has(first) && surnames.has(second)
}

// A card statement can cut the last characters off.
const company = /(?:公司|银行|集团|企业|有限(?:责任)?公?|股份公?)$/u
const brackets = /\([^()]*\)/g

/** A surname with one or two more characters, or a name the source already masked. Also as a part of a longer name. */
export function personName(name: string) {
  const full = withoutPrefix(name)
  // What stands in the brackets of a company is its city or trade.
  const text = company.test(full) ? full.replace(brackets, '') : full
  return full.includes('*') || [text, text.replace(brackets, ''), ...text.split(/[\s()\-_—|/,，、:：]+/u)].some(looksLikePerson)
}

const interestWords = '利息|结息|付息|计息'
const besideInterest = '应付|应收|个人|单位|对公|活期|定期|通知|储蓄|存款|账户|帐户|银行|批量|季度|年度|月度|贷款|本期|人民币'
const afterInterest = '支出|收入|入账|转入|自动|手工|计提|冲销|税|新|旧'
/** A statement can cut the text off within a word. */
const cutWords = `${interestWords}|${besideInterest}|${afterInterest}`.split('|').flatMap(word => [...word].slice(1).map((_, i) => word.slice(0, i + 1))).join('|')
const interest = new RegExp(`^(?:${besideInterest})*(?:${interestWords})(?:${interestWords}|${besideInterest}|${afterInterest}|\\d)*(?:${cutWords})?$`, 'u')
/** Interest of a bank, such as 应付利息-应付个人活期存款利息(自动计提）（新). 应 is a surname too, so all of the text has to be made of these words. */
export const bankInterest = (text: string) => interest.test(withoutPrefix(text).replace(/[\s()\-_—|/,，、:：]/gu, ''))

const organization = /(?:店|馆|铺|厅|厂|公司|银行|集团|大学|医院|学校|超市|商行|经营部|事务所|合作社|委员会|基金会|基金|证券)$/u
/** The name says that it is no private person. */
export function organizationName(name: string) {
  const text = withoutPrefix(name).replace(/\([^()]*\)$/u, '').replace(/\s/g, '')
  return !text || bankInterest(name) || !personName(name) && (known.has(text) || organization.test(text))
}
