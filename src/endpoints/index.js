import { localPathEndpoint } from './local-path.js'
import { lanEndpoint } from './lan-peer.js'
import { webdavEndpoint } from './webdav.js'
import { sftpEndpoint } from './sftp.js'

/**
 * The transport registry the engine looks up by a peer's `kind`.
 *
 * Each factory receives one stored peer record and returns an endpoint that the
 * engine drives through the same four operations, so adding a transport never
 * touches planning, conflict handling or the page.
 */
export const TRANSPORTS = {
  'local-path': (peer) => localPathEndpoint({ id: peer.peerId, label: peer.label, root: peer.root }),
  lan: (peer, context = {}) => lanEndpoint({ ...peer, shareId: context.shareId ?? peer.shareId }),
  webdav: (peer, context = {}) => webdavEndpoint(peer, { mirrorDir: context.mirrorDir }),
  sftp: (peer, context = {}) => sftpEndpoint(peer, { mirrorDir: context.mirrorDir }),
}

export const TRANSPORT_KINDS = Object.keys(TRANSPORTS)

/** The fields each endpoint kind needs, surfaced to the page and to validation. */
export const TRANSPORT_FIELDS = {
  'local-path': [{ name: 'root', label: 'Directory path', required: true, hint: 'A local path, a mounted drive, or \\\\wsl$\\<distro>\\…' }],
  lan: [
    { name: 'url', label: 'Peer URL', required: true, hint: 'https://192.168.1.20:34455' },
    { name: 'token', label: 'Device token', required: true, secret: true },
  ],
  webdav: [
    { name: 'url', label: 'WebDAV URL', required: true, hint: 'https://nas.local:5006/projects' },
    { name: 'username', label: 'Username', required: false },
    { name: 'password', label: 'Password', required: false, secret: true },
  ],
  sftp: [
    { name: 'host', label: 'Host', required: true },
    { name: 'port', label: 'Port', required: false, hint: '22 by default' },
    { name: 'username', label: 'Username', required: true },
    { name: 'password', label: 'Password', required: false, secret: true },
    { name: 'privateKeyPath', label: 'Private key path', required: false },
    { name: 'root', label: 'Remote directory', required: true },
  ],
}
