import fs from 'node:fs'
import path from 'node:path'
import { commitPart, readStreamToPart, removeQuietly, resolveInside } from '../transfer.js'

/**
 * A peer endpoint is one remote side of a share. Two families exist:
 *
 * - `peer`   — the same plugin on another machine (LAN, HTTPS + paired token).
 *   It publishes hashes, so planning is exact and cheap.
 * - `dumb`   — plain storage the plugin cannot ask questions of (local path,
 *   WebDAV, SFTP). It keeps a mirror document of the hashes it last committed,
 *   and any stat that disagrees with that document forces a re-read.
 *
 * The interface every endpoint implements:
 *   id, kind, label
 *   list()                        -> Map<rel, { hash|null, size, mtime }>
 *   readFile(rel)                 -> Promise<Buffer>
 *   writeFile(rel, buffer, meta)  -> Promise<void>
 *   deleteFile(rel)               -> Promise<void>
 */

/** Hashes recorded for a dumb endpoint, persisted beside it. */
export function createMirror(file) {
  let state = { version: 1, files: {} }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && parsed.version === 1 && parsed.files) state = parsed
  } catch {
    // No mirror yet: every remote file re-reads once, then the mirror is warm.
  }
  return {
    get(rel) {
      return state.files[rel] ?? null
    },
    all() {
      return { ...state.files }
    },
    set(rel, entry) {
      state.files[rel] = entry
    },
    remove(rel) {
      delete state.files[rel]
    },
    save() {
      const tmp = file + '.tmp'
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(tmp, JSON.stringify(state))
        fs.renameSync(tmp, file)
      } catch (error) {
        try {
          fs.rmSync(tmp, { force: true })
        } catch {
          // Preserve the actionable save error; cleanup is best effort.
        }
        const wrapped = new Error(`mirror: cannot save '${file}': ${error?.message ?? error}`, { cause: error })
        if (error?.code) wrapped.code = error.code
        throw wrapped
      }
    },
  }
}

export const MIRROR_DIR = '.kyokirelay'
export const MIRROR_FILE = 'state.json'

/**
 * A local directory as an endpoint: this machine's own path, a mounted drive,
 * or a WSL distribution reached through `\\wsl$`.
 */
export function localPathEndpoint({ id, label = id, root }) {
  const mirror = createMirror(path.join(root, MIRROR_DIR, MIRROR_FILE))

  function walk() {
    const out = new Map()
    let complete = true
    const errors = []
    const stack = ['']
    while (stack.length > 0) {
      const relDir = stack.pop()
      const absDir = relDir === '' ? root : path.join(root, relDir)
      let listing
      try {
        listing = fs.readdirSync(absDir, { withFileTypes: true })
      } catch (error) {
        complete = false
        errors.push(`${relDir || '.'}: ${error?.code ?? error}`)
        continue
      }
      for (const dirent of listing) {
        const rel = relDir === '' ? dirent.name : `${relDir}/${dirent.name}`
        const posix = rel.split(path.sep).join('/')
        if (posix === MIRROR_DIR || posix.startsWith(MIRROR_DIR + '/')) continue
        if (posix.split('/').includes('.git') || posix.split('/').includes('node_modules')) continue
        if (dirent.isDirectory()) {
          stack.push(rel)
          continue
        }
        if (!dirent.isFile()) continue
        try {
          const stat = fs.statSync(path.join(root, rel))
          const known = mirror.get(posix)
          const same = known && known.size === stat.size && Math.abs((known.mtime ?? 0) - stat.mtimeMs) < 1
          out.set(posix, { hash: same ? known.hash : null, size: stat.size, mtime: stat.mtimeMs })
        } catch (error) {
          // Locked or vanished between listing and stat: next pass decides.
          complete = false
          errors.push(`${posix}: ${error?.code ?? error}`)
        }
      }
    }
    out.complete = complete
    out.errors = errors
    return out
  }

  return {
    id,
    kind: 'local-path',
    label,
    root,
    async list() {
      return walk()
    },
    async readFile(rel) {
      const abs = resolveInside(root, rel)
      return fs.promises.readFile(abs)
    },
    async readFileStream(rel) {
      return fs.createReadStream(resolveInside(root, rel), { highWaterMark: 1024 * 1024 })
    },
    async writeFileStream(rel, readable, meta = {}) {
      const abs = resolveInside(root, rel)
      const result = await readStreamToPart(readable, abs, {
        mtime: meta.mtime,
        expectedHash: typeof meta.hash === 'string' && meta.hash !== '' ? meta.hash : undefined,
        expectedSize: Number.isFinite(meta.size) ? meta.size : undefined,
      })
      const stat = await fs.promises.stat(abs)
      mirror.set(rel, { hash: result.hash, size: stat.size, mtime: stat.mtimeMs })
      mirror.save()
    },
    async writeFile(rel, buffer, meta = {}) {
      const abs = resolveInside(root, rel)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      const tmp = abs + '.kwr-part'
      try {
        await fs.promises.writeFile(tmp, buffer)
      } catch (error) {
        removeQuietly(tmp)
        throw error
      }
      commitPart(tmp, abs, { mtime: meta.mtime })
      // Record the filesystem's actual timestamp, not the requested one. This
      // keeps the next walk's stat comparison valid even on coarse filesystems.
      const stat = await fs.promises.stat(abs)
      mirror.set(rel, {
        hash: typeof meta.hash === 'string' && meta.hash !== '' ? meta.hash : null,
        size: stat.size,
        mtime: stat.mtimeMs,
      })
      mirror.save()
    },
    async deleteFile(rel) {
      try {
        fs.rmSync(resolveInside(root, rel), { force: true })
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      mirror.remove(rel)
      mirror.save()
    },
    /** Record hashes this device learned while reading, so later passes stay cheap. */
    remember(rel, entry) {
      mirror.set(rel, entry)
      mirror.save()
    },
  }
}
