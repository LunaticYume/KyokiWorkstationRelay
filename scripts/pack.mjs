import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Package the plugin into an installable tarball under dist/.
 *
 * The version must be identical in package.json and the Host's VERSION
 * constant: tarball installs cannot be updated in place (remove + reinstall),
 * so every pack must carry a fresh, consistent version.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function readVersions(base = root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'))
  const host = fs.readFileSync(path.join(base, 'index.js'), 'utf8')
  const match = /const VERSION = '([^']+)'/.exec(host)
  return { packageVersion: pkg.version, hostVersion: match ? match[1] : null }
}

export function checkVersions(base = root) {
  const { packageVersion, hostVersion } = readVersions(base)
  if (!hostVersion) throw new Error('pack: index.js has no `const VERSION` declaration')
  if (packageVersion !== hostVersion) {
    throw new Error(`pack: version mismatch — package.json is ${packageVersion}, index.js VERSION is ${hostVersion}`)
  }
  return packageVersion
}

function resolvePnpm() {
  // Prefer the runtime-bundled pnpm next to this Node, else PATH.
  const runtimeDeps = path.resolve(path.dirname(process.execPath), '..', '..')
  const candidates = [
    process.env.DSH_PNPM,
    path.join(runtimeDeps, 'pnpm', 'bin', 'pnpm.mjs'),
    path.join(runtimeDeps, 'dependencies', 'pnpm', 'bin', 'pnpm.mjs'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (candidate.endsWith('.mjs') && fs.existsSync(candidate)) {
      return { file: process.execPath, args: [candidate] }
    }
  }
  return { file: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args: [], shell: true }
}

function main() {
  const version = checkVersions()
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true })
  const pnpm = resolvePnpm()
  const out = execFileSync(pnpm.file, [...pnpm.args, 'pack', '--pack-destination', 'dist'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], shell: Boolean(pnpm.shell) })
  const tarball = out.trim().split('\n').pop().trim()
  const full = path.isAbsolute(tarball) ? tarball : path.join(root, 'dist', tarball)
  const stat = fs.statSync(full)
  console.log(`packed: ${path.basename(full)} (${(stat.size / 1024).toFixed(1)} KiB, version ${version})`)
  console.log('install on another machine: Plugins > Add plugin → choose this .tgz file (dependencies install automatically).')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
