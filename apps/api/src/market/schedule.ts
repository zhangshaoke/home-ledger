import { shanghaiDay, shiftDay } from '../modules/investments/dates'

export const closeCron = '30 21 * * 1-5'
export const retryCron = '0 9 * * 2-6'

export function weekday(date: string): number {
  return new Date(date + 'T00:00:00Z').getUTCDay()
}

export function nextPriceUpdate(now: Date): string {
  const today = shanghaiDay(now)
  for (let offset = 0; offset <= 3; offset++) {
    const date = shiftDay(today, offset)
    const dow = weekday(date)
    for (const [eligible, time] of [[dow >= 2 && dow <= 6, '09:00'], [dow >= 1 && dow <= 5, '21:30']] as const) {
      const scheduled = date + 'T' + time + ':00+08:00'
      if (eligible && +new Date(scheduled) > +now) return scheduled
    }
  }
  throw new Error('Could not find next market update')
}

export function lastScheduledClose(now: Date): string {
  let date = shanghaiDay(now)
  if (+now < +new Date(date + 'T21:30:00+08:00')) date = shiftDay(date, -1)
  while ([0, 6].includes(weekday(date))) date = shiftDay(date, -1)
  return date
}
