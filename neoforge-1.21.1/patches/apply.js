// Re-apply our three node_modules patches after npm install.
// Idempotent: copies the shipped files over the dependency sources if they differ.
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const TARGETS = [
  ['patches/compression.js', 'node_modules/minecraft-protocol/src/transforms/compression.js'],
  ['patches/commandRegistry.js', 'node_modules/minecraft-protocol-forge/src/client/commandRegistry.js'],
  ['patches/neoforgeChecks.js', 'node_modules/minecraft-protocol-forge/src/client/neoforgeChecks.js'],
]

for (const [src, dst] of TARGETS) {
  const from = path.join(ROOT, src)
  const to = path.join(ROOT, dst)
  try {
    const a = fs.readFileSync(from)
    const b = fs.existsSync(to) ? fs.readFileSync(to) : null
    if (b && a.equals(b)) {
      console.log('[patch] up to date:', dst)
      continue
    }
    fs.copyFileSync(from, to)
    console.log('[patch] applied:', dst)
  } catch (e) {
    console.error('[patch] failed:', dst, e.message)
    process.exitCode = 1
  }
}
