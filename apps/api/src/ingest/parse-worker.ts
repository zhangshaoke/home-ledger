import { parentPort, workerData } from 'node:worker_threads'
import { unpack, type LockedPdf } from './archive'
import { IntakeError, PasswordRequired } from './parser'

const { filename, bytes, password } = workerData as { filename: string; bytes: Uint8Array; password?: string }

const locked: LockedPdf[] = []

unpack(filename, Buffer.from(bytes), password, locked).then(
  files => parentPort?.postMessage({ files, locked }),
  error => parentPort?.postMessage({
    passwordRequired: error instanceof PasswordRequired,
    error: error instanceof IntakeError ? error.message : 'Invalid statement or archive',
  }),
)
