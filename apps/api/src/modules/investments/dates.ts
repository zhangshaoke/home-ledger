import { BadRequestException } from '@nestjs/common'

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
}

export function day(value: unknown): string {
  if (!isDay(value)) throw new BadRequestException('Invalid date')
  return value
}

export function shiftDay(date: string, offset: number): string {
  const shifted = new Date(date + 'T00:00:00Z')
  shifted.setUTCDate(shifted.getUTCDate() + offset)
  return shifted.toISOString().slice(0, 10)
}

export function monthEnd(month: string): string {
  const end = new Date(month + '-01T00:00:00Z')
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return end.toISOString().slice(0, 10)
}

export function shanghaiDay(now: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now)
}
