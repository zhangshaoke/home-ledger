import { stat } from 'node:fs/promises'

/** On Windows the folder of the user keeps others out, and a file has no such mode. */
export async function expectMode(path: string, mode: number) {
  if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(mode)
}
