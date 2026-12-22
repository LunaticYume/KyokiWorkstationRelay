import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { CHUNK_SIZE, chunkCount } from './hash.js'

/**
 * Streaming file transfer.
 *
 * A receiver writes into `<name>.kwr-part` and renames only after the input has
 * ended and any requested size/hash checks have passed. Interrupted streaming
 * transfers restart the whole file; the legacy bitmap helpers remain for API
 * compatibility, but no network resume protocol is implemented here.
 */

export const PART_SUFFIX = '.kwr-part'

/** Resolve a share-relative path with traversal impossible. */
export function resolveInside(root, rel) {
  if (typeof rel !== 'string' || rel.trim() === '') throw new Error('path: empty')
  if (rel.includes('\u0000')) throw new Error('path: NUL byte')
  const posix = rel.replace(/\\/g, '/')
  if (posix.startsWith('/')) throw new Error('path: absolute')
  const segments = posix.split('/')
  if (segments.some((segment) => segment === '..' || segment === '')) throw new Error('path: traversal')
  const absolute = path.resolve(root, ...segments)
  const rootResolved = path.resolve(root)
  const prefix = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep
  if (absolute !== rootResolved && !absolute.startsWith(prefix)) throw new Error('path: escapes share root')
  return absolute
}

export function readChunk(file, chunkIndex, chunkSize = CHUNK_SIZE) {
  const offset = chunkIndex * chunkSize
  const length = chunkSize
  const buffer = Buffer.allocUnsafe(length)
  const handle = fs.openSync(file, 'r')
  try {
    const read = fs.readSync(handle, buffer, 0, length, offset)
    return buffer.subarray(0, read)
  } finally {
    fs.closeSync(handle)
  }
}

export function writeChunk(partFile, chunkIndex, buffer, chunkSize = CHUNK_SIZE) {
  const offset = chunkIndex * chunkSize
  const handle = fs.openSync(partFile, 'r+')
  try {
    fs.writeSync(handle, buffer, 0, buffer.length, offset)
  } finally {
    fs.closeSync(handle)
  }
}

export function ensurePart(partFile, size) {
  fs.mkdirSync(path.dirname(partFile), { recursive: true })
  const handle = fs.openSync(partFile, 'w')
  try {
    fs.ftruncateSync(handle, size)
  } finally {
    fs.closeSync(handle)
  }
}

/** Bit helpers: index -> bit, "which chunks of `chunkCount` do I still need". */

export function toBitmapBase64(bitmap) {
  return Buffer.from(bitmap).toString('base64')
}

export function fromBitmapBase64(text, count) {
  let buffer = Buffer.alloc(Math.ceil(count / 8))
  try {
    const decoded = Buffer.from(String(text ?? ''), 'base64')
    if (decoded.length === buffer.length) buffer = decoded
  } catch {
    // A malformed bitmap means "start from zero", never "assume complete".
  }
  return buffer
}

export function hasChunk(bitmap, index) {
  return (bitmap[index >> 3] & (1 << (index & 7))) !== 0
}

export function setChunk(bitmap, index) {
  bitmap[index >> 3] |= 1 << (index & 7)
}

export function missingChunks(bitmap, count) {
  const missing = []
  for (let index = 0; index < count; index += 1) {
    if (!hasChunk(bitmap, index)) missing.push(index)
  }
  return missing
}

export function isComplete(bitmap, count) {
  for (let index = 0; index < count; index += 1) {
    if (!hasChunk(bitmap, index)) return false
  }
  return true
}

/**
 * Commit a verified part file into place: create parent directories, replace the
 * target atomically, and carry the source's modification time across.
 */
export function commitPart(partFile, target, { mtime } = {}) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  try {
    // rename replaces an existing destination where the platform supports it.
    // Removing it first would destroy the last good copy if the rename failed.
    fs.renameSync(partFile, target)
  } catch (error) {
    if (process.platform === 'win32' && ['EACCES', 'EBUSY', 'EEXIST', 'EPERM'].includes(error?.code)) {
      const wrapped = new Error(
        `transfer: cannot replace '${target}' (${error.code}). Close the application using the target or check its permissions, then retry; the complete part remains at '${partFile}'.`,
        { cause: error },
      )
      wrapped.code = error.code
      wrapped.target = target
      wrapped.partFile = partFile
      throw wrapped
    }
    throw error
  }
  if (Number.isFinite(mtime) && mtime > 0) {
    try {
      const date = new Date(mtime)
      fs.utimesSync(target, date, date)
    } catch {
      // Timestamp preservation is cosmetic; the content already committed.
    }
  }
  return target
}

export function removeQuietly(file) {
  try {
    fs.rmSync(file, { force: true })
  } catch {
    // Best effort: the part file is excluded from every scan anyway.
  }
}

export function partPathOf(target) {
  return target + PART_SUFFIX
}

/**
 * Stream one input into `<target>.kwr-part`, then commit it.
 *
 * Chunks written to disk are at most 1 MiB and backpressure is honoured. On an
 * input/write/validation error the partial file is removed by default; pass
 * `keepPartOnError: true` to retain it for diagnosis. A commit error always
 * retains the complete part so a locked target never discards the transfer.
 * Every call truncates an old part file: retrying restarts the whole file.
 *
 * @returns `{ target, partFile, size, hash }` after the commit succeeds.
 */
export async function readStreamToPart(readable, target, {
  mtime,
  signal,
  expectedSize,
  expectedHash,
  keepPartOnError = false,
} = {}) {
  const partFile = partPathOf(target)
  const hash = crypto.createHash('sha256')
  let size = 0
  fs.mkdirSync(path.dirname(partFile), { recursive: true })
  // Create/truncate before attaching the input so even an immediate source
  // failure has a well-defined part-file cleanup/retention result.
  fs.closeSync(fs.openSync(partFile, 'w'))

  try {
    await pipeline(
      readable,
      async function* measure(source) {
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          hash.update(buffer)
          size += buffer.length
          for (let offset = 0; offset < buffer.length; offset += CHUNK_SIZE) {
            yield buffer.subarray(offset, Math.min(offset + CHUNK_SIZE, buffer.length))
          }
        }
      },
      fs.createWriteStream(partFile, { highWaterMark: CHUNK_SIZE }),
      signal ? { signal } : {},
    )

    const digest = hash.digest('hex')
    if (expectedSize !== undefined && size !== expectedSize) {
      throw new Error(`transfer: size mismatch for '${target}': expected ${expectedSize}, received ${size}`)
    }
    if (expectedHash !== undefined && digest !== String(expectedHash).toLowerCase()) {
      throw new Error(`transfer: hash mismatch for '${target}': expected ${expectedHash}, received ${digest}`)
    }

    try {
      commitPart(partFile, target, { mtime })
    } catch (error) {
      if (error && typeof error === 'object') {
        error.target ??= target
        error.partFile ??= partFile
      }
      throw error
    }
    return { target, partFile, size, hash: digest }
  } catch (error) {
    // A successfully written part that failed only at commit is deliberately
    // retained. All earlier failures follow the explicit cleanup option.
    if (fs.existsSync(partFile) && error?.partFile !== partFile && !keepPartOnError) {
      try {
        await fs.promises.rm(partFile, { force: true })
      } catch (cleanupError) {
        if (error && typeof error === 'object') {
          error.cleanupError = cleanupError
          error.partFile = partFile
        }
      }
    }
    throw error
  }
}

/** Stream a local file to a target without buffering the whole file. */
export async function copyFileInChunks(source, target, options = {}) {
  if (path.resolve(source) === path.resolve(target) || path.resolve(source) === path.resolve(partPathOf(target))) {
    throw new Error(`transfer: source and destination must differ ('${source}')`)
  }
  return readStreamToPart(
    fs.createReadStream(source, { highWaterMark: CHUNK_SIZE }),
    target,
    options,
  )
}

/**
 * Where a transfer resumes from, given the receiver's bitmap.
 * @returns `{ count, bitmap, missing, complete }`
 */
export function resumeState(size, bitmapText) {
  const count = chunkCount(size)
  const bitmap = fromBitmapBase64(bitmapText, count)
  const missing = missingChunks(bitmap, count)
  return { count, bitmap, missing, complete: missing.length === 0 }
}
