import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'

/** A free port for a server started later. It lies below the range from which macOS and Linux hand out ports,
 * so no outgoing connection or `listen(0)` of a parallel test takes it in between. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = randomInt(20000, 32000)
    const listener = createServer()
    try {
      listener.listen(port, '0.0.0.0')
      await once(listener, 'listening')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') continue
      throw error
    }
    await new Promise(done => listener.close(done))
    return port
  }
}
