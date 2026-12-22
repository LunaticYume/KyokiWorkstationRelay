/** Public surface of the session-sync core for endpoints / index.js. */

export {
  BUNDLE_SCHEMA,
  SESSION_FORMAT,
  hashEvent,
  digestFromAttachmentId,
  collectAttachmentRefs,
  validateAttachmentEntry,
  normalizeSessionMeta,
  normalizeBundle,
  assertBundleIntegrity,
  writeBundle,
  readBundle,
} from './bundle.js'

export {
  eventHashList,
  compareEvents,
  planBundleSync,
  indexBundle,
  normalizeBundleMeta,
  bundleContentDigest,
} from './compare.js'

export {
  recoverArchive,
  importBundle,
  listArchived,
  readArchived,
  resolveDivergence,
  takeoverArchived,
} from './archive.js'

export {
  collectSessionGraph,
  exportRootToBundle,
  createSeededDshSession,
  takeoverFromDsh,
} from './dsh-io.js'

export {
  SessionSyncError,
  syncError,
  canonicalJson,
  isoNow,
  isValidSessionId,
  assertSessionId,
} from './util.js'
