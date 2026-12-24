import type { Server } from 'node:http'

/**
 * The desktop app starts the service as its child and asks for the end by message, because Windows has no SIGTERM.
 * The end of the app is the end of the service too. Without a channel to a parent, as in the image, this does nothing.
 */
export function onParentShutdown(end: () => void) {
  if (!process.channel) return
  let asked = false
  const once = () => {
    if (!asked) end()
    asked = true
  }
  process.on('message', message => {
    if ((message as { type?: unknown } | null)?.type === 'shutdown') once()
  })
  process.once('disconnect', once)
  // The channel alone must not keep a process alive that failed to start.
  process.channel.unref()
}

/**
 * Ends the web process after the requests that are running. A browser keeps connections open on which it has not asked
 * for anything yet. Closing the server alone would wait for them.
 */
export function endWithParent(server: Server, close: () => Promise<void>) {
  if (!process.channel) return
  let active = 0
  server.on('request', (_request, response) => {
    active++
    response.once('close', () => { active-- })
  })
  onParentShutdown(() => {
    setInterval(() => { if (!active) server.closeAllConnections() }, 50)
    void close().finally(() => process.exit())
  })
}
