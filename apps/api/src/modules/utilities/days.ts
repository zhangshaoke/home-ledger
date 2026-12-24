/** Days as whole numbers, so that time can be counted. */
export const dayOf = (date: string) => Date.parse(date + 'T00:00:00Z') / 86_400_000
export const dateOf = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10)
export const monthOf = (day: number) => dateOf(day).slice(0, 7)
