import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(async ({ command, isPreview }) => {
  const fixtures = command === 'serve' && !isPreview && process.env.LEDGER_WEB_FIXTURES === '1'
  const fixturePlugin = fixtures ? [{
    name: 'ledger-dev-fixtures',
    apply: 'serve' as const,
    configureServer: async (server: import('vite').ViteDevServer) => {
      const { fixtureServer } = await import('./dev/server')
      server.middlewares.use(fixtureServer())
    },
  }] : []
  return {
    plugins: [react(), ...fixturePlugin],
    server: fixtures ? {} : { proxy: { '/api': { target: 'http://localhost:3000' }, '/skill.md': { target: 'http://localhost:3000' }, '/mcp': { target: 'http://localhost:3000' } } },
  }
})
