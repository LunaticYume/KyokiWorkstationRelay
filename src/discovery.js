import dgram from 'node:dgram'

/**
 * UDP beacon discovery.
 *
 * A beacon carries only what is needed to *find* a peer — device id, port, and
 * whether it is pairable. It never carries a token or a path, so a beacon
 * captured on the LAN reveals nothing usable on its own.
 */

const BEACON_PORT = 34456
const BEACON_INTERVAL_MS = 5000
const MAX_SEEN = 64

export function createDiscovery({ deviceId, port, label = null, logger = console }) {
  let socket = null
  let timer = null
  const seen = new Map()

  function start() {
    if (socket) return
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    socket.on('error', (error) => {
      logger.warn?.(`kyoki-workstation-relay discovery: ${error?.message ?? error}`)
      stop()
    })
    socket.on('message', (message, remote) => {
      try {
        const payload = JSON.parse(message.toString('utf8'))
        if (!payload || payload.product !== '@local/kyoki-workstation-relay') return
        if (payload.deviceId === deviceId) return
        seen.set(payload.deviceId, {
          deviceId: payload.deviceId,
          label: payload.label ?? null,
          host: remote.address,
          port: Number(payload.port ?? 0),
          at: Date.now(),
        })
        if (seen.size > MAX_SEEN) {
          const oldest = [...seen.entries()].sort((a, b) => a[1].at - b[1].at)[0]
          if (oldest) seen.delete(oldest[0])
        }
      } catch {
        // Not ours, or torn; a foreign packet is not an error.
      }
    })
    socket.bind(BEACON_PORT, () => {
      try {
        socket.setBroadcast(true)
      } catch {
        // A host without broadcast permission still answers directed sends.
      }
    })

    timer = setInterval(() => {
      if (!socket) return
      const payload = Buffer.from(JSON.stringify({
        product: '@local/kyoki-workstation-relay',
        deviceId,
        label,
        port,
        pairing: true,
      }))
      socket.send(payload, BEACON_PORT, '255.255.255.255', () => {})
    }, BEACON_INTERVAL_MS)
    if (typeof timer.unref === 'function') timer.unref()
  }

  function stop() {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    if (socket) {
      try {
        socket.close()
      } catch {
        // Already closed.
      }
      socket = null
    }
  }

  /** Peers heard from recently, freshest first. */
  function list(now = Date.now(), ttlMs = 30_000) {
    return [...seen.values()]
      .filter((entry) => now - entry.at <= ttlMs)
      .sort((a, b) => b.at - a.at)
  }

  return { start, stop, list, get running() { return Boolean(socket) } }
}
