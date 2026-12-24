import { BadRequestException } from '@nestjs/common'
import type { Prisma } from '../../generated/client'

/** The same list as in the shared contract, which the API cannot load at run time. */
export const provinces = ['北京', '天津', '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江', '上海', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南',
  '湖北', '湖南', '广东', '广西', '海南', '重庆', '四川', '贵州', '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆']

/** The province of the petrol price when the environment names one. none: no price is fetched. */
export const fixedProvince = () => process.env.LEDGER_PETROL_PROVINCE?.trim() || null

export function provinceInput(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  if (!provinces.includes(value as string)) throw new BadRequestException('没有这个省份')
  return value as string
}

/**
 * Official electricity prices by province, filled in when it is chosen. One meter, below 1 kV, with taxes and surcharges.
 * The page of the source names no first day, so its own date stands here.
 */
const officialTariffs: Record<string, Prisma.UtilityTariffCreateInput & { id: string }> = {
  浙江: {
    id: 'electricity-zhejiang', kind: 'electricity', validFrom: '2024-05-30',
    tiers: '[{"upTo":2760,"price":0.538,"peak":0.568,"valley":0.288},{"upTo":4800,"price":0.588,"peak":0.618,"valley":0.338},{"upTo":null,"price":0.838,"peak":0.868,"valley":0.588}]',
    timeOfUse: true, valleyShare: null,
    source: '浙江省电网销售电价表（象山县政府公开）https://www.xiangshan.gov.cn/art/2024/5/30/art_1229796252_59176250.html', sourceDate: '2024-05-30',
  },
}

/** Stores the province. The electricity prices of another one go, unless the owner changed them. */
export async function setProvince(tx: Prisma.TransactionClient, province: string | null) {
  const before = (await tx.dashboardSettings.findUnique({ where: { id: 1 } }))?.province ?? null
  if (before === province) return
  await tx.dashboardSettings.upsert({ where: { id: 1 }, create: { id: 1, province }, update: { province } })
  if (before && officialTariffs[before]) await tx.utilityTariff.deleteMany({ where: officialTariffs[before] as Prisma.UtilityTariffWhereInput })
  const tariff = province && officialTariffs[province]
  if (tariff && !await tx.utilityTariff.count({ where: { kind: tariff.kind } })) await tx.utilityTariff.create({ data: tariff })
}
