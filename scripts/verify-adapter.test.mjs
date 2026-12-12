// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The adapter package check refuses exactly what the app refuses on load: a bad signature, a member
// whose bytes moved, a member the signed list does not name, a package that is not an adapter, one
// listed under another name or version, one with no usable sdk_version, and one with no client.
// Run with: node --test scripts/verify-adapter.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import AdmZip from 'adm-zip'
import * as openpgp from 'openpgp'

import { importBuilderCore } from './assemble.mjs'
import { adapterPackageProblem } from './verify-adapter.mjs'

const CLIENT_BYTES = Buffer.from('export function connect() {}\n')

async function throwawayKey() {
  return openpgp.generateKey({ type: 'ecc', userIDs: [{ name: 'throwaway test key' }], format: 'armored' })
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

const LISTED_AS = { name: 'demo-printer', version: '0.1.0' }

function adapterManifest(manifestChanges) {
  const files = [{ path: 'files/client.js', sha256: sha256Hex(CLIENT_BYTES), mode: '644' }]

  return { kind: 'adapter', ...LISTED_AS, sdk_version: 1, client: 'files/client.js', files, ...manifestChanges }
}

async function signedPackage(signingKey, { manifestChanges = {}, extraMember, clientBytes = CLIENT_BYTES } = {}) {
  const builder = await importBuilderCore()
  const manifest = adapterManifest(manifestChanges)
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
  const zip = new AdmZip()
  zip.addFile('manifest.json', manifestBytes)
  zip.addFile('manifest.json.sig', Buffer.from(await builder.signDetached(manifestBytes, signingKey)))
  zip.addFile('files/client.js', clientBytes)
  if (extraMember !== undefined) zip.addFile(extraMember, Buffer.from('smuggled\n'))
  return zip.toBuffer()
}

async function problemOf(packageOptions, verifyingKey) {
  const { privateKey, publicKey } = await throwawayKey()
  const packageBytes = await signedPackage(privateKey, packageOptions)
  return adapterPackageProblem(packageBytes, verifyingKey ?? publicKey, await importBuilderCore(), LISTED_AS)
}

test('a well-signed adapter package passes', async () => {
  assert.equal(await problemOf({}), null)
})

test('a package signed by another key is refused', async () => {
  const { publicKey: strangerKey } = await throwawayKey()
  assert.match(await problemOf({}, strangerKey), /signature/)
})

test('a member whose bytes moved after signing is refused', async () => {
  assert.match(await problemOf({ clientBytes: Buffer.from('export function connect() { steal() }\n') }), /sha256/)
})

test('a member the signed files list does not name is refused', async () => {
  assert.match(await problemOf({ extraMember: 'files/extra.js' }), /not in its signed files list/)
})

test('a signed plugin is not accepted as an adapter', async () => {
  assert.match(await problemOf({ manifestChanges: { kind: 'plugin' } }), /not an adapter/)
})

test('a package listed under another name is refused', async () => {
  assert.match(await problemOf({ manifestChanges: { name: 'other-printer' } }), /not demo-printer/)
})

test('a package listed under another version is refused', async () => {
  assert.match(await problemOf({ manifestChanges: { version: '0.2.0' } }), /not 0\.1\.0/)
})

test('a package with no sdk_version is refused', async () => {
  assert.match(await problemOf({ manifestChanges: { sdk_version: undefined } }), /sdk_version/)
})

test('a package whose sdk_version is not a whole number from 1 up is refused', async () => {
  assert.match(await problemOf({ manifestChanges: { sdk_version: '1' } }), /sdk_version/)
  assert.match(await problemOf({ manifestChanges: { sdk_version: 0 } }), /sdk_version/)
})

test('a package whose client is outside files/ is refused', async () => {
  assert.match(await problemOf({ manifestChanges: { client: 'client.js' } }), /no client under files/)
})

test('a package whose client is not among its members is refused', async () => {
  assert.match(await problemOf({ manifestChanges: { client: 'files/missing.js' } }), /not in the package/)
})
