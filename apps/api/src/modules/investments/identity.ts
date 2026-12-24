/** Holdings and trades with these ids are derived from the statements. Everything else was entered by the owner. */
export const automatic = 'fund:'
export const isAutomatic = (id: string) => id.startsWith(automatic)
