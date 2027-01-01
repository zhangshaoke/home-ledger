/** The environment of a program whose clock starts at noon of a day in Shanghai and runs on. */
export const clockAt = (day: string) => ({ NODE_OPTIONS: '--import=data:text/javascript,' + encodeURIComponent(`
  const Real = Date
  const ahead = Real.parse('${day}T12:00:00+08:00') - Real.now()
  globalThis.Date = class Date extends Real {
    constructor(...parts) { if (parts.length) super(...parts); else super(Real.now() + ahead) }
    static now() { return Real.now() + ahead }
  }`) })
