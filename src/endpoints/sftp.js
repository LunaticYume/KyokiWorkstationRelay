import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createMirror, MIRROR_DIR, MIRROR_FILE } from './local-path.js'

/**
 * SFTP endpoint: a private SSH host with a directory we may write.
 *
 * `ssh2` is imported lazily so a profile that never configures an SSH peer does
 * not pay for loading it. One connection serves a whole pass and is closed in
 * `close()`, which the engine calls when it is done with the endpoint.
 */

const CONNECT_TIMEOUT_MS = 20_000
const MIRROR_ROOT = path.join(process.env.DSH_HOME ?? path.join(process.cwd(), '.dsh'), 'storages', 'kyoki-workstation-relay', 'mirrors')

function loadSftpModule() {
  return import('ssh2')
}

export function sftpEndpoint(peer, { mirrorDir = null } = {}) {
  const mirror = createMirror(
    mirrorDir
      ? path.join(mirrorDir, MIRROR_FILE)
      : path.join(MIRROR_ROOT, String(peer.peerId), MIRROR_FILE),
  )
  const remoteRoot = String(peer.root ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  if (remoteRoot === '') throw new Error('sftp endpoint: root is required')

  let client = null
  let sftp = null

  async function connect() {
    if (sftp) return sftp
    let Ssh2
    try {
      Ssh2 = await loadSftpModule()
    } catch (error) {
      throw new Error(`sftp endpoint: the 'ssh2' package is unavailable (${error?.message ?? error})`)
    }
    client = new Ssh2.Client()
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('sftp endpoint: connect timed out')), CONNECT_TIMEOUT_MS)
      client.once('ready', () => {
        clearTimeout(timer)
        resolve()
      })
      client.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      const config = {
        host: peer.host,
        port: Number(peer.port ?? 22),
        username: peer.username,
        readyTimeout: CONNECT_TIMEOUT_MS,
      }
      if (peer.password) config.password = peer.password
      if (peer.privateKeyPath) {
        try {
          config.privateKey = fs.readFileSync(peer.privateKeyPath)
        } catch (error) {
          clearTimeout(timer)
          reject(new Error(`sftp endpoint: cannot read private key (${error?.message ?? error})`))
          return
        }
      }
      client.connect(config)
    })
    sftp = await new Promise((resolve, reject) => {
      client.sftp((error, session) => (error ? reject(error) : resolve(session)))
    })
    return sftp
  }

  function absolute(rel) {
    return rel === '' ? remoteRoot : `${remoteRoot}/${rel}`
  }

  function readdir(session, directory) {
    return new Promise((resolve, reject) => {
      session.readdir(directory, (error, list) => (error ? reject(error) : resolve(list)))
    })
  }

  function stat(session, target) {
    return new Promise((resolve, reject) => {
      session.stat(target, (error, stats) => (error ? reject(error) : resolve(stats)))
    })
  }

  function readFile(session, target) {
    return new Promise((resolve, reject) => {
      session.readFile(target, (error, buffer) => (error ? reject(error) : resolve(buffer)))
    })
  }

  function writeFile(session, target, buffer) {
    return new Promise((resolve, reject) => {
      session.writeFile(target, buffer, (error) => (error ? reject(error) : resolve()))
    })
  }

  function mkdir(session, target) {
    return new Promise((resolve, reject) => {
      session.mkdir(target, (error) => (error && error.code !== 4 ? reject(error) : resolve()))
    })
  }

  function unlink(session, target) {
    return new Promise((resolve, reject) => {
      session.unlink(target, (error) => {
        // SFTP status 2 is "no such file"; every other failure must reach the
        // caller so a deletion is never reported as applied.
        if (error && error.code !== 2) reject(error)
        else resolve()
      })
    })
  }

  /**
   * Rename within one SFTP session, preferring OpenSSH's posix-rename extension
   * (which atomically replaces an existing destination) and falling back to the
   * standard rename when the server does not advertise it.
   */
  function renameOver(session, from, to) {
    return new Promise((resolve, reject) => {
      const standard = () => {
        try {
          session.rename(from, to, (error) => (error ? reject(error) : resolve()))
        } catch (error) {
          reject(error)
        }
      }
      let extensions = null
      try {
        extensions = session._extensions ?? null
      } catch {
        extensions = null
      }
      const supported = typeof session.ext_openssh_rename === 'function'
        && (extensions === null || extensions['posix-rename@openssh.com'] === '1')
      if (supported) {
        try {
          session.ext_openssh_rename(from, to, (error) => {
            if (!error) {
              resolve()
              return
            }
            standard()
          })
          return
        } catch {
          // Fall through to the standard rename.
        }
      }
      standard()
    })
  }

  async function ensureParents(session, rel) {
    const segments = rel.split('/')
    segments.pop()
    let current = ''
    for (const segment of segments) {
      if (segment === '') continue
      current = current === '' ? segment : `${current}/${segment}`
      await mkdir(session, absolute(current))
    }
  }

  function tempRelFor(rel) {
    const slash = rel.lastIndexOf('/')
    const dir = slash === -1 ? '' : rel.slice(0, slash + 1)
    return `${dir}.kwr-upload-${crypto.randomBytes(6).toString('hex')}.part`
  }

  async function cleanupTemp(session, target) {
    try {
      await unlink(session, target)
    } catch {
      // Best effort: preserve the original upload/rename error.
    }
  }

  async function walk() {
    const session = await connect()
    const out = new Map()
    let complete = true
    const errors = []
    const queue = ['']
    while (queue.length > 0) {
      const relDir = queue.shift()
      let list
      try {
        list = await readdir(session, absolute(relDir))
      } catch (error) {
        // An unreadable directory makes the listing partial; the engine must
        // not interpret the missing entries as remote deletions.
        complete = false
        errors.push(`${relDir || '.'}: ${error?.message ?? error}`)
        continue
      }
      for (const item of list) {
        const rel = relDir === '' ? item.filename : `${relDir}/${item.filename}`
        if (rel === MIRROR_DIR || rel.startsWith(MIRROR_DIR + '/')) continue
        if (rel.split('/').some((segment) => segment === '.git' || segment === 'node_modules')) continue
        if (/^\.kwr-upload-[0-9a-f]+\.part$/.test(item.filename)) continue
        const isDirectory = typeof item.isDirectory === 'function' ? item.isDirectory() : item.longname?.startsWith('d')
        if (isDirectory) {
          queue.push(rel)
          continue
        }
        const known = mirror.get(rel)
        const mtime = (item.mtime ?? 0) * 1000
        const same = known && known.size === item.size && Math.abs((known.mtime ?? 0) - mtime) < 1000
        out.set(rel, { hash: same ? known.hash : null, size: item.size, mtime })
      }
    }
    out.complete = complete
    out.errors = errors
    return out
  }

  async function close() {
    // Clear references before ending the client so repeated/concurrent close
    // calls never try to release the same connection twice.
    const activeClient = client
    client = null
    sftp = null
    if (!activeClient) return
    try {
      activeClient.end()
    } catch {
      // Already closed; releasing local references is still complete.
    }
  }

  return {
    id: peer.peerId,
    kind: 'sftp',
    label: peer.label ?? peer.peerId,

    async list() {
      return walk()
    },

    async readFile(rel) {
      const session = await connect()
      return readFile(session, absolute(rel))
    },

    async readFileStream(rel) {
      const session = await connect()
      return session.createReadStream(absolute(rel))
    },

    async writeFileStream(rel, readable, meta = {}) {
      const session = await connect()
      await ensureParents(session, rel)
      const tempAbs = absolute(tempRelFor(rel))
      const targetAbs = absolute(rel)
      try {
        await pipeline(readable, session.createWriteStream(tempAbs))
        await renameOver(session, tempAbs, targetAbs)
      } catch (error) {
        await cleanupTemp(session, tempAbs)
        throw error
      }
      mirror.set(rel, { hash: meta.hash ?? null, size: meta.size ?? null, mtime: meta.mtime ?? Date.now() })
      mirror.save()
    },

    async writeFile(rel, buffer, meta = {}) {
      const session = await connect()
      await ensureParents(session, rel)
      const tempAbs = absolute(tempRelFor(rel))
      const targetAbs = absolute(rel)
      try {
        await writeFile(session, tempAbs, buffer)
        await renameOver(session, tempAbs, targetAbs)
      } catch (error) {
        await cleanupTemp(session, tempAbs)
        throw error
      }
      mirror.set(rel, { hash: meta.hash ?? null, size: buffer.length, mtime: meta.mtime ?? Date.now() })
      mirror.save()
    },

    async deleteFile(rel) {
      const session = await connect()
      await unlink(session, absolute(rel))
      mirror.remove(rel)
      mirror.save()
    },

    remember(rel, entry) {
      mirror.set(rel, entry)
      mirror.save()
    },

    /** Health probe for the page: connect, stat the root, disconnect. */
    async probe() {
      try {
        const session = await connect()
        const stats = await stat(session, remoteRoot)
        return { ok: true, directory: stats.isDirectory() }
      } finally {
        await close()
      }
    },

    close,
  }
}
