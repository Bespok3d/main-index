// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The package an atom from a fork points at, its signature checked the way the app checks it at
// install: found under the account that released it, signed by exactly the key the atom names as
// publisher, and holding the plugin and version the atom lists. The app installs an unsigned package
// at the unknown tier, so the index never lists one from outside the org.
import { isDeepStrictEqual } from 'node:util'
import AdmZip from 'adm-zip'
import { readKeys } from 'openpgp'
import { jsonOrNull } from './json-or-null.mjs'

const RAW_FILE_BASE = 'https://raw.githubusercontent.com'
const PUBLISHER_REPO = 'bespok3d-publisher'
// The refs the app reads a publisher repository at: its default branch, then main.
const PUBLISHER_REPO_REFS = ['HEAD', 'main']
const ARMOR_HEADER = /-----BEGIN PGP /g
// A submission names the urls this check downloads, so a server that never answers or answers without
// end must not hold the check up or fill the runner's memory.
const DOWNLOAD_TIMEOUT_MS = 120_000
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024
const PACKAGE_REQUEST_HEADERS = { accept: 'application/octet-stream' }

function isOversized(response) {
  return Number(response.headers?.get('content-length') ?? 0) > MAX_DOWNLOAD_BYTES
}

// The chunks read so far are counted as they come, because a server may send a body with no length, or
// a wrong one, and only the count stops it from filling the runner's memory.
async function cappedChunks(reader, chunks, byteCount) {
  const { done, value } = await reader.read()
  if (done) return chunks
  const readByteCount = byteCount + value.byteLength
  if (readByteCount > MAX_DOWNLOAD_BYTES) return reader.cancel().then(() => null, () => null)
  return cappedChunks(reader, [...chunks, value], readByteCount)
}

async function bodyBytes(response) {
  if (response.body === null) return Buffer.alloc(0)
  const chunks = await Promise.resolve().then(() => cappedChunks(response.body.getReader(), [], 0)).catch(() => null)
  return chunks === null ? null : Buffer.concat(chunks)
}

// The body at url, or null when it cannot be had. Redirects are followed because a release asset is
// served from storage the release url redirects to.
export async function fetchBytes(url, fetchImpl, headers = PACKAGE_REQUEST_HEADERS) {
  const request = { headers, redirect: 'follow', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }
  const response = await Promise.resolve().then(() => fetchImpl(url, request)).catch(() => null)
  if (response === null || !response.ok || isOversized(response)) return null
  return bodyBytes(response)
}

// The fingerprint of armoredKey when it is exactly one public key, otherwise null. openpgp reads only
// the first armored block of a file, so a second block is counted here or it would pass unseen.
export async function solePublicKeyFingerprint(armoredKey) {
  if (typeof armoredKey !== 'string') return null
  if ((armoredKey.match(ARMOR_HEADER) ?? []).length !== 1) return null
  const keys = await readKeys({ armoredKeys: armoredKey }).catch(() => [])
  if (keys.length !== 1 || keys[0].isPrivate()) return null
  return keys[0].getFingerprint().toLowerCase()
}

function publisherRepoKeyUrls(account, publisher) {
  return PUBLISHER_REPO_REFS.map((gitRef) => `${RAW_FILE_BASE}/${account}/${PUBLISHER_REPO}/${gitRef}/keys/${publisher.toLowerCase()}/key.asc`)
}

// The armored key of exactly `publisher`, from the account's publisher repository first and then the
// key bucket, or null. `bucketKey(accountLowercase)` reads the bucket file as this pull request leaves it.
export async function publisherKeyFor(account, publisher, sources) {
  const fetched = await Promise.all(publisherRepoKeyUrls(account, publisher).map((url) => fetchBytes(url, sources.fetchImpl)))
  const candidates = [...fetched.map((bytes) => (bytes === null ? null : bytes.toString('utf8'))), sources.bucketKey(account.toLowerCase())]
  const fingerprints = await Promise.all(candidates.map(solePublicKeyFingerprint))
  const position = fingerprints.indexOf(publisher.toLowerCase())
  return position === -1 ? null : candidates[position]
}

function signedManifestOf(packageBytes) {
  const zip = new AdmZip(packageBytes)
  const manifestEntry = zip.getEntry('manifest.json')
  const signatureEntry = zip.getEntry('manifest.json.sig')
  if (manifestEntry === null || signatureEntry === null) return null
  return { manifestBytes: manifestEntry.getData(), armoredSignature: signatureEntry.getData().toString('utf8') }
}

// undefined when the bytes are no zip archive at all: a download that is not a package.
function readableSignedManifest(packageBytes) {
  try {
    return signedManifestOf(packageBytes)
  } catch {
    return undefined
  }
}

function sameJson(atomValue, packageValue) {
  return JSON.stringify(atomValue) === JSON.stringify(packageValue)
}

// The builder writes the manifest's conflicts into the atom, a missing list or a non-array as none.
function conflictsOf(manifest) {
  return Array.isArray(manifest.conflicts) ? manifest.conflicts : []
}

function manifestProblem(manifest, atom) {
  if (manifest === null) return 'its package manifest is not valid JSON'
  if (manifest.name !== atom.name) return `its package holds ${manifest.name}, not ${atom.name}`
  if (manifest.version !== atom.version) return `its package is version ${manifest.version}, not ${atom.version}`
  if (typeof manifest.publisher !== 'string' || manifest.publisher.toLowerCase() !== atom.publisher.toLowerCase()) return 'its package names a different publisher'
  if (atom.fingerprint !== undefined && manifest.fingerprint !== atom.fingerprint) return 'its package fingerprint differs from the atom'
  if (!sameJson(atom.conflicts ?? [], conflictsOf(manifest))) return 'its package conflicts differ from the atom'
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) return 'its signed manifest lists no files'
  return null
}

// The atom fields the builder writes beside the ones it derives from the manifest: where the package and
// its readme are, the source fingerprint, and the release kind its publish step stamps on the atom.
const ATOM_ONLY_FIELDS = ['doc_url', 'download_url', 'fingerprint', 'release_kind']
// The release step rewrites these derived links into release asset urls, so only their presence can be
// held to the signed package.
const RELEASE_LINK_FIELDS = ['changelog_url']
// The store tells a user whether a plugin runs as root from these fields.
const ROOT_FLAG_FIELDS = ['declares_root', 'runas_classes']
// manifestProblem holds these to the package already, the publisher without regard to case, as the app
// reads it.
const IDENTITY_FIELDS = ['name', 'version', 'publisher']

// The builder writes the manifest's raw service requirements into the atom too, a missing list or a
// non-array as none, and the builder core does not export that step. The assembler turns them into the
// plugin's dependencies, so they are held to the package like every derived field.
function requireOf(manifest) {
  return Array.isArray(manifest.require) ? manifest.require : []
}

function derivedAtomFields(manifest, builder) {
  return { ...builder.sharedEntryFields(manifest), require: requireOf(manifest) }
}

// Key order is not compared: a contributor may format the atom with sorted keys.
function atomSaysWhatPackageSays(atom, derivedEntry, field) {
  if (IDENTITY_FIELDS.includes(field)) return true
  if (RELEASE_LINK_FIELDS.includes(field)) return field in atom
  return isDeepStrictEqual(atom[field], derivedEntry[field])
}

function differingFieldProblem(atom, field) {
  if (!(field in atom)) return `it leaves out ${field}, which its signed package gives`
  if (ROOT_FLAG_FIELDS.includes(field)) return `its ${field} differs from what its signed package says about running as root`
  return `its ${field} differs from what its signed package says`
}

// The index lists what an atom says, so every field the builder derives from the signed manifest must be
// in the atom exactly as derived: an atom could otherwise claim a service, drop a dependency or hide a
// plugin that runs as root. A field the builder does not write cannot ride in on a fork either.
function entryFieldsProblem(manifest, atom, builder) {
  const derivedEntry = derivedAtomFields(manifest, builder)
  const knownFields = new Set([...Object.keys(derivedEntry), ...ATOM_ONLY_FIELDS])
  const unknownField = Object.keys(atom).find((field) => !knownFields.has(field))
  if (unknownField !== undefined) return `the atom carries ${unknownField}, which this index's builder does not write from its signed package`
  const differingField = Object.keys(derivedEntry).find((field) => !atomSaysWhatPackageSays(atom, derivedEntry, field))
  return differingField === undefined ? null : differingFieldProblem(atom, differingField)
}

// Why the app would not install this package as the atom's, or null.
export async function packageProblem(packageBytes, atom, armoredKey, builder) {
  const signed = readableSignedManifest(packageBytes)
  if (signed === undefined) return 'its download is not a package'
  if (signed === null) return 'its package is not signed'
  const verified = await Promise.resolve().then(() => builder.verifyDetached(signed.manifestBytes, signed.armoredSignature, armoredKey)).catch(() => false)
  if (!verified) return 'its package signature does not check out against the publisher key'
  const manifest = jsonOrNull(signed.manifestBytes.toString('utf8'))
  return manifestProblem(manifest, atom) ?? entryFieldsProblem(manifest, atom, builder)
}
