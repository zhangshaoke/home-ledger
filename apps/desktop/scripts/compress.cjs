// electron-builder does not know the format with the best compression, which every supported macOS reads.
const { execFileSync } = require('node:child_process')
const { renameSync } = require('node:fs')

module.exports = ({ artifactPaths }) => {
  for (const path of artifactPaths.filter(path => path.endsWith('.dmg'))) {
    const small = path.replace(/dmg$/, 'small.dmg')
    execFileSync('hdiutil', ['convert', path, '-format', 'ULMO', '-o', small], { stdio: ['ignore', 'ignore', 'inherit'] })
    renameSync(small, path)
  }
  return []
}
