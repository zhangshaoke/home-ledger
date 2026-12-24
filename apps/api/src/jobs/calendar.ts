export const timezone = 'Asia/Shanghai'
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

export function localClock(now = new Date()) {
  const [date, time] = clock.format(now).split(' ')
  return { date, time }
}

export function addDays(date: string, days: number) {
  const value = new Date(date + 'T00:00:00Z')
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export function monthDay(month: string, day: number, offset = 0) {
  const date = new Date(month + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + offset + 1, 0)
  if (date.getUTCDate() > day) date.setUTCDate(day)
  return date.toISOString().slice(0, 10)
}

export function nextCycle(date: string, cycle: string, anchor: number) {
  return monthDay(date.slice(0, 7), anchor, cycle === 'yearly' ? 12 : 1)
}
