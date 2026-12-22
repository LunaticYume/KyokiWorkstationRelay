import crypto from 'node:crypto'
import fs from 'node:fs'

/** Content hashing: one streaming sha256 per file, no buffering of the whole file. */

export const CHUNK_SIZE = 1024 * 1024

export function hashFile(file, signal) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(file, { highWaterMark: CHUNK_SIZE })
    const onAbort = () => {
      stream.destroy()
      reject(new Error('hash-aborted'))
    }
    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', (error) => {
      signal?.removeEventListener?.('abort', onAbort)
      reject(error)
    })
    stream.on('end', () => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve(hash.digest('hex'))
    })
  })
}

/**
 * Hash a readable stream without buffering it. Consumes the stream to the end,
 * so callers hand it the endpoint's own stream and nothing else reads it.
 */
export async function hashStream(readable, signal) {
  const hash = crypto.createHash('sha256')
  const onAbort = () => {
    try {
      readable.destroy(new Error('hash-aborted'))
    } catch {
      // The iterator's rejection below is the actionable failure.
    }
  }
  if (signal) {
    if (signal.aborted) {
      onAbort()
      throw new Error('hash-aborted')
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    for await (const chunk of readable) {
      hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
  } finally {
    signal?.removeEventListener?.('abort', onAbort)
  }
  return hash.digest('hex')
}

/** Hash a plain string (used for pairing digests and account fingerprints). */
export function hashText(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex')
}

/** Hash a buffer (used by the chunked transfer verifier). */
export function hashBuffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

export function chunkCount(size) {
  return size === 0 ? 0 : Math.ceil(size / CHUNK_SIZE)
}
