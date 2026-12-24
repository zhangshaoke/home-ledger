import { chmod, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'

import type { Settings } from '@ledger/shared'
import { replaceFile } from '../../files'

export interface AiConfig {
  apiKey?: string
  keyPath?: string
  model?: string
  /** for the chat only */
  chatModel?: string
  baseUrl?: string
  timeoutMs?: number
}

export function aiConfig(env = process.env): AiConfig {
  return {
    apiKey: env.DEEPSEEK_API_KEY,
    keyPath: resolve(env.LEDGER_DATA_DIR ?? './data', 'secrets/deepseek.key'),
    model: env.DEEPSEEK_MODEL,
    chatModel: env.DEEPSEEK_CHAT_MODEL,
    baseUrl: env.DEEPSEEK_BASE_URL,
  }
}

export function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[!-~]{1,256}$/.test(key)
}

export async function effectiveKey(config: AiConfig): Promise<{ key?: string; source: Settings['aiKeySource'] }> {
  if (config.keyPath) {
    try {
      const saved = (await readFile(config.keyPath, 'utf8')).trim()
      if (validKey(saved)) return { key: saved, source: 'saved' }
    } catch {
      // The environment remains available if the separate secrets file cannot be read.
    }
  }
  const key = config.apiKey?.trim()
  return validKey(key) ? { key, source: 'env' } : { source: null }
}

async function secretsFolder(path: string) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await chmod(dirname(path), 0o700)
}

/** Writes a secret that must not exist yet. False when it does, also when another process was faster. */
export async function createKey(path: string, key: string) {
  await secretsFolder(path)
  let file
  try {
    file = await open(path, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
  try {
    await file.writeFile(key + '\n')
    await file.sync()
  } catch (error) {
    await file.close()
    await rm(path, { force: true })
    throw error
  }
  await file.close()
  return true
}

export async function storeKey(path: string, key: string) {
  await secretsFolder(path)
  const temporary = path + '.' + randomUUID()
  try {
    await writeFile(temporary, key + '\n', { mode: 0o600, flag: 'wx' })
    await replaceFile(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

export function deepSeekRequest(config: AiConfig, request: typeof fetch, key: string, path: string, body?: string,
  signal = AbortSignal.timeout(config.timeoutMs ?? 8000)) {
  const url = new URL(config.baseUrl ?? 'https://api.deepseek.com')
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid DeepSeek endpoint')
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + path
  return request(url, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + key, ...(body ? { 'content-type': 'application/json' } : {}) },
    redirect: 'error', signal, body,
  })
}
