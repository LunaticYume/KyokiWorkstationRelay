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
  const match = /const\s+VERSION\s*=\s*['"]([^'"]+)['"]/.exec(host)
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

export function expectedTarballName(packageName, version) {
  const base = String(packageName).replace(/^@/, '').replace(/\//g, '-')
  return `${base}-${version}.tgz`
}

export function resolvePackedTarball(output, { packageName, version, base = root }) {
  const lines = String(output).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const tarball = lines[lines.length - 1]
  if (!tarball) throw new Error('pack: pnpm pack did not report a tarball path')
  const actual = path.basename(tarball)
  const expected = expectedTarballName(packageName, version)
  if (actual !== expected) {
    throw new Error(`pack: unexpected tarball "${actual}" (expected ${expected})`)
  }
  const full = path.isAbsolute(tarball) ? tarball : path.join(base, 'dist', tarball)
  if (!fs.existsSync(full)) throw new Error(`pack: tarball not found at ${full}`)
  return full
}

export function isMainModule(entryPath = process.argv[1], moduleUrl = import.meta.url) {
  if (!entryPath) return false
  try {
    return fs.realpathSync.native(path.resolve(entryPath)) === fs.realpathSync.native(fileURLToPath(moduleUrl))
  } catch {
    return false
  }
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
  if (process.platform === 'win32') {
    // DEP0190: never enable shell execution alongside an args array. Invoke
    // the command interpreter explicitly and pass the fixed command line.
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c'], command: 'pnpm.cmd' }
  }
  return { file: 'pnpm', args: [] }
}

function main() {
  const version = checkVersions()
  const packageName = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true })
  const pnpm = resolvePnpm()
  const args = pnpm.command ? [...pnpm.args, `${pnpm.command} pack --pack-destination dist`] : [...pnpm.args, 'pack', '--pack-destination', 'dist']
  const out = execFileSync(pnpm.file, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const full = resolvePackedTarball(out, { packageName, version })
  const stat = fs.statSync(full)
  console.log(`packed: ${path.basename(full)} (${(stat.size / 1024).toFixed(1)} KiB, version ${version})`)
  console.log('install on another machine: Plugins > Add plugin → choose this .tgz file (dependencies install automatically).')
}

if (isMainModule()) main()
