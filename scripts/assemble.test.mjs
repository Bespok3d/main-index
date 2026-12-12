// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Unit tests for the collection (kind:collection) path through main-index assemble.mjs: a collection
// atom committed here is partitioned into the published collections[] (kind stripped), and the
// envelope always carries a collections[] slot. Run with: node --test scripts/assemble.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { INDEX_LIFETIME_DAYS, assemble, withExpiry } from './assemble.mjs'

const COLLECTION_ATOM = {
  kind: 'collection',
  name: 'all-the-tags',
  title: 'All the Tags',
  version: '0.1.0',
  updated_at: '2026-06-30',
  members: [{ id: 'rfid-ntag', version: '>=0.1.6' }],
  doc_url: 'all-the-tags/doc/README.md',
  publisher: 'PLACEHOLDER',
}

const PLUGIN_ATOM = {
  name: 'spoolman',
  title: 'Spoolman',
  version: '0.1.4',
  updated_at: '2026-05-31',
  provides: ['spoolman-service'],
  require: [],
  conflicts: [],
  download_url: 'spoolman-0.1.4.b3',
  publisher: 'PLACEHOLDER',
}

test('assemble partitions collection atoms into collections[] and strips the kind discriminator', () => {
  const index = assemble([PLUGIN_ATOM, COLLECTION_ATOM], [])
  assert.deepEqual(index.plugins.map((plugin) => plugin.name), ['spoolman'])
  assert.equal(index.collections.length, 1)
  assert.equal(index.collections[0].name, 'all-the-tags')
  assert.equal(index.collections[0].kind, undefined)
  assert.deepEqual(index.collections[0].members, [{ id: 'rfid-ntag', version: '>=0.1.6' }])
  assert.equal(index.updated, '2026-06-30')
})

test('a branch cannot publish two versions of the same plugin in one index', () => {
  assert.throws(() => assemble([PLUGIN_ATOM, { ...PLUGIN_ATOM, version: '0.1.5-pre' }]), /duplicate atom name/)
})

test('assemble keeps stamping list trust and always emits a collections[] slot', () => {
  const index = assemble([], [{ name: 'Material Tags', url: 'github:Bespok3d/material-tags/index.json' }])
  assert.deepEqual(index.collections, [])
  assert.equal(index.lists[0].trust, 'project')
})

test('assemble stamps the org author on the store envelope', () => {
  const index = assemble([PLUGIN_ATOM], [], 'AABBCCDD')
  assert.equal(index.author, 'bespoked')
  assert.deepEqual(Object.keys(index), ['schema_version', 'name', 'publisher', 'author', 'updated', 'plugins', 'collections', 'adapters', 'lists'])
})

// Adapters sit in their own top-level section: a 0.7.7 app reads only plugins, collections and lists,
// so an adapter anywhere else in reach of that app would be offered to it as a plugin.
test('assemble always emits an adapters[] slot of its own', () => {
  assert.deepEqual(assemble([PLUGIN_ATOM], []).adapters, [])
})

test('assemble routes an adapter atom into adapters[], never plugins[], with its own publisher and without its kind', () => {
  const adapterAtom = { kind: 'adapter', name: 'snapmaker-u1', version: '0.1.0', updated_at: '2026-12-10', sdk_version: 1, download_url: 'snapmaker-u1-0.1.0.b3', publisher: 'EE55' }
  const index = assemble([PLUGIN_ATOM, adapterAtom], [], 'AABBCCDD')
  assert.deepEqual(index.plugins.map((entry) => entry.name), ['spoolman'])
  assert.deepEqual(index.adapters, [{ name: 'snapmaker-u1', version: '0.1.0', updated_at: '2026-12-10', sdk_version: 1, download_url: 'snapmaker-u1-0.1.0.b3', publisher: 'EE55' }])
  assert.equal(index.updated, '2026-12-10')
})

test('assemble carries an entry\'s app floor onto the published entry', () => {
  const index = assemble([{ ...PLUGIN_ATOM, min_app_version: '0.7.8' }, { ...COLLECTION_ATOM, min_app_version: '0.7.8' }], [])
  assert.equal(index.plugins[0].min_app_version, '0.7.8')
  assert.equal(index.collections[0].min_app_version, '0.7.8')
})

test('a signed index expires thirty days after it was signed', () => {
  const index = withExpiry(assemble([PLUGIN_ATOM], []), new Date('2026-12-10T08:00:00.000Z'))
  assert.equal(INDEX_LIFETIME_DAYS, 30)
  assert.equal(index.expires, '2027-01-09T08:00:00.000Z')
})

test('assemble stamps org author and the signer publisher onto an org-owned list ref', () => {
  const index = assemble([], [{ name: 'Material Tags', url: 'github:Bespok3d/material-tags/index.json' }], 'AABBCCDD')
  assert.equal(index.lists[0].author, 'bespoked')
  assert.equal(index.lists[0].publisher, 'AABBCCDD')
  assert.deepEqual(Object.keys(index.lists[0]), ['name', 'url', 'trust', 'author', 'publisher'])
})

test('assemble stamps an org list published as a release asset exactly like one read from the repo', () => {
  const released = 'https://github.com/Bespok3d/material-tags/releases/latest/download/index.json'
  const index = assemble([], [{ name: 'Material Tags', url: released }], 'AABBCCDD')
  assert.equal(index.lists[0].trust, 'project')
  assert.equal(index.lists[0].author, 'bespoked')
  assert.equal(index.lists[0].publisher, 'AABBCCDD')
})

test('assemble leaves a third-party list ref without an org author or publisher, and lets a ref override', () => {
  const community = assemble([], [{ name: 'Acme Tags', url: 'github:Acme/tags/index.json' }], 'AABBCCDD')
  assert.equal(community.lists[0].trust, 'community')
  assert.equal('author' in community.lists[0], false)
  assert.equal('publisher' in community.lists[0], false)
  const pinned = assemble([], [{ name: 'Acme Tags', url: 'github:Acme/tags/index.json', author: 'acme', publisher: 'EE55' }], 'AABBCCDD')
  assert.equal(pinned.lists[0].author, 'acme')
  assert.equal(pinned.lists[0].publisher, 'EE55')
})

// Shipped live in 0.7.7: assembly stamped the org fingerprint on every entry, so pushraker, u1-audio
// and the Mauker plugins all read as the org's own project plugins.
test('assemble keeps the publisher each plugin and collection atom declares, not the list signer', () => {
  const thirdPartyFingerprint = '3e3d7df8a2ee788b8d9852e853d5b82b0a3e48fa'
  const thirdPartyPlugin = { ...PLUGIN_ATOM, name: 'pushraker', publisher: thirdPartyFingerprint }
  const thirdPartyCollection = { ...COLLECTION_ATOM, publisher: thirdPartyFingerprint }
  const index = assemble([thirdPartyPlugin, thirdPartyCollection], [], 'AABBCCDD')
  assert.equal(index.plugins[0].publisher, thirdPartyFingerprint)
  assert.equal(index.collections[0].publisher, thirdPartyFingerprint)
  assert.equal(index.publisher, 'AABBCCDD')
})

// The defect this pair pins shipped live on 2026-08-30: rfid-ntag requires three doors the u1-base
// plugins provide, u1-base publishes its own sub-list rather than committing atoms here, and the
// assembly answered by writing the raw SERVICE NAMES into deps. The app read those as package ids,
// found no such package, and refused rfid-ntag and everything behind it for every user.
const RFID_ATOM = {
  name: 'rfid-ntag',
  title: 'RFID NTAG',
  version: '0.1.6',
  updated_at: '2026-06-30',
  provides: ['rfid-service'],
  require: [{ service: 'u1-base-toolhead', cardinality: 'one' }],
  conflicts: [],
  download_url: 'rfid-ntag-0.1.6.b3',
  publisher: 'PLACEHOLDER',
}

test('assemble resolves a require met by a referenced sub-list to that plugin id', () => {
  const index = assemble([RFID_ATOM], [], 'AABBCCDD', [{ name: 'u1-base-toolhead', provides: ['u1-base-toolhead'] }], [{ name: 'u1-base-toolhead', download_url: 'https://example.invalid/toolhead.b3', deps: [] }])
  assert.deepEqual(index.plugins[0].deps, ['u1-base-toolhead'])
})

test('the signed root includes the exact published base package needed for an RFID install', () => {
  const base = { name: 'u1-base-toolhead', version: '0.1.0', download_url: 'https://example.invalid/u1-base-toolhead-0.1.0.b3', deps: [] }
  const index = assemble([RFID_ATOM], [], 'AABBCCDD', [{ name: base.name, provides: ['u1-base-toolhead'] }], [base])
  assert.deepEqual(index.plugins.map((plugin) => plugin.name), ['rfid-ntag', base.name])
  assert.deepEqual(index.plugins[1], base)
  assert.deepEqual(index.plugins[0].deps, [base.name])
})

test('root refuses a dependency with no published package URL rather than advertising an un-installable RFID plugin', () => {
  assert.throws(() => assemble([RFID_ATOM], [], 'AABBCCDD', [{ name: 'u1-base-toolhead', provides: ['u1-base-toolhead'] }]), /required package is not published/)
})

test('Spoolman pulls RFID and every published base dependency into the signed root', () => {
  const baseNames = ['u1-base-print-task-config', 'u1-base-fm175xx-reader', 'u1-base-filament-detect']
  const baseEntries = baseNames.map((name) => ({ name, version: '0.1.0', download_url: `https://example.invalid/${name}.b3`, deps: [] }))
  const rfid = { ...RFID_ATOM, require: baseNames.map((service) => ({ service })) }
  const spoolman = { ...PLUGIN_ATOM, require: [{ service: 'rfid-service' }] }
  const providers = baseNames.map((name) => ({ name, provides: [name] }))
  const index = assemble([rfid, spoolman], [], 'AABBCCDD', providers, baseEntries)
  assert.deepEqual(index.plugins.find((entry) => entry.name === 'rfid-ntag').deps, baseNames)
  assert.deepEqual(index.plugins.find((entry) => entry.name === 'spoolman').deps, ['rfid-ntag'])
  assert.deepEqual(index.plugins.filter((entry) => baseNames.includes(entry.name)).map((entry) => entry.name).sort(), [...baseNames].sort())
})

test('assemble refuses to publish a require nothing provides, instead of naming the service as a dep', () => {
  assert.throws(() => assemble([RFID_ATOM], [], 'AABBCCDD'), /u1-base-toolhead/)
})

test('assemble keeps the build fingerprint on each plugin entry, so a same-version rebuild reads as an update', () => {
  const fingerprint = 'a'.repeat(64)
  const index = assemble([{ ...PLUGIN_ATOM, fingerprint }, COLLECTION_ATOM], [])
  assert.equal(index.plugins[0].fingerprint, fingerprint)
})
