import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { Cards } from './archive'
import { IntakeError, type Statement } from './parser'

/** unpack() of the built code in a thread of Node. Jest cannot load the reader for PDFs, so files with one need `pnpm build` first. */
export function builtUnpack() {
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads')
    const { unpack } = require(workerData + '/archive.js')
    const { IntakeError } = require(workerData + '/parser.js')
    parentPort.on('message', ({ name, bytes, password, cards }) => unpack(name, Buffer.from(bytes), password, [], cards).then(
      files => parentPort.postMessage({ files }), error => parentPort.postMessage({ message: error.message, intake: error instanceof IntakeError })))
  `, { eval: true, workerData: resolve('dist/ingest') })
  let last: Promise<unknown> = Promise.resolve()
  return {
    unpack(name: string, bytes: Buffer, password?: string, cards?: Cards): Promise<{ hash: string; statement: Statement }[]> {
      const answer = last.then(() => new Promise<{ hash: string; statement: Statement }[]>((done, fail) => {
        worker.once('error', fail)
        worker.once('message', ({ files, message, intake }) => {
          worker.off('error', fail)
          if (files) done(files)
          else fail(intake ? new IntakeError(message) : new Error(message))
        })
        worker.postMessage({ name, bytes, password, cards })
      }))
      last = answer.catch(() => undefined)
      return answer
    },
    close: () => worker.terminate(),
  }
}
