import { parentPort, workerData } from 'node:worker_threads'
import { type Cards, unpack, type LockedPdf } from './archive'
import { IntakeError, PasswordRequired } from './parser'

const { filename, bytes, password, cards } = workerData as { filename: string; bytes: Uint8Array; password?: string; cards?: Cards }

const locked: LockedPdf[] = []

unpack(filename, Buffer.from(bytes), password, locked, cards).then(
  files => parentPort?.postMessage({ files, locked }),
  error => parentPort?.postMessage({
    passwordRequired: error instanceof PasswordRequired,
    error: error instanceof IntakeError ? error.message : 'Invalid statement or archive',
  }),
)
