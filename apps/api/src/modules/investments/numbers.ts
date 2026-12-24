import { BadRequestException, UnprocessableEntityException } from '@nestjs/common'

const scale = 10_000n
export const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)

export function parseScaled(value: unknown): bigint {
  if (typeof value !== 'string' || !/^-?\d{1,16}(?:\.\d{1,4})?$/.test(value)) {
    throw new BadRequestException('Use decimal text with at most four decimal places')
  }
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.')
  const scaled = BigInt(whole) * scale + BigInt(fraction.padEnd(4, '0'))
  if (scaled > maxSafe) throw new BadRequestException('Decimal exceeds the supported range')
  return value.startsWith('-') ? -scaled : scaled
}

export function decimal(value: bigint): string {
  const sign = value < 0n ? '-' : ''
  const absolute = value < 0n ? -value : value
  const fraction = (absolute % scale).toString().padStart(4, '0').replace(/0+$/, '')
  return sign + (absolute / scale).toString() + (fraction ? '.' + fraction : '')
}

export function cents(value: unknown): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new BadRequestException('Use a nonnegative safe integer for cents')
  }
  return BigInt(value)
}

export function safeNumber(value: bigint): number {
  if (value > maxSafe || value < -maxSafe) throw new UnprocessableEntityException('Investment value exceeds the supported range')
  return Number(value)
}

export function marketCents(shares: bigint, price: bigint): bigint {
  const product = shares * price
  const sign = product < 0n ? -1n : 1n
  return sign * ((sign * product + 500_000n) / 1_000_000n)
}
