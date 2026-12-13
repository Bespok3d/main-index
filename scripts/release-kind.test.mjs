// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { assembleSignedIndex, importBuilderCore } from './assemble.mjs'
import { registerAtoms } from './register-atoms.mjs'

const { generateKey } = createRequire(import.meta.resolve('@bespok3d/builder'))('openpgp')
const builder = await importBuilderCore()

const FIXTURE_PUBLISHER = 'ebea5883b6b78915f54ce04155d4a458dd7e71ba'
const ANOTHER_PUBLISHER = '0123456789abcdef0123456789abcdef01234567'

function atom(name, version, releaseKind) {
  return { name, version, publisher: FIXTURE_PUBLISHER, download_url: `https://fixture.invalid/${name}-${version}.b3`, ...(releaseKind ? { release_kind: releaseKind } : {}) }
}

function atomAt(directory, name) {
  return JSON.parse(readFileSync(join(directory, `${name}.atom.json`), 'utf8'))
}

function stageAtom(directory, entry) {
  writeFileSync(join(directory, `${entry.name}.${entry.release_kind}.atom.json`), JSON.stringify(entry))
}

test('candidate registration replaces only the selected dev atom while main and unrelated units stay intact', () => {
  const source = mkdtempSync(join(tmpdir(), 'atom-source-'))
  const dev = mkdtempSync(join(tmpdir(), 'atom-dev-'))
  const main = mkdtempSync(join(tmpdir(), 'atom-main-'))
  const incumbent = atom('selected', '1.0.0')
  const unrelated = atom('unrelated', '4.0.0')
  ;[dev, main].forEach((branch) => {
    writeFileSync(join(branch, 'selected.atom.json'), JSON.stringify(incumbent))
    writeFileSync(join(branch, 'unrelated.atom.json'), JSON.stringify(unrelated))
  })
  stageAtom(source, atom('selected', '2.0.0-pre', 'draft'))
  assert.deepEqual(registerAtoms(source, dev, 'draft', ['selected']), ['selected.atom.json'])
  assert.equal(atomAt(dev, 'selected').version, '2.0.0-pre')
  assert.equal('release_kind' in atomAt(dev, 'selected'), false)
  assert.deepEqual(atomAt(main, 'selected'), incumbent)
  stageAtom(source, atom('selected', '2.0.0-pre', 'prerelease'))
  writeFileSync(join(dev, 'selected.draft.atom.json'), JSON.stringify(atom('selected', '2.0.0-pre', 'draft')))
  registerAtoms(source, dev, 'prerelease', ['selected'])
  const candidate = readFileSync(join(dev, 'selected.atom.json'))
  registerAtoms(source, dev, 'prerelease', ['selected'])
  assert.deepEqual(readFileSync(join(dev, 'selected.atom.json')), candidate)
  assert.equal(existsSync(join(dev, 'selected.draft.atom.json')), false)
  stageAtom(source, atom('selected', '2.0.0', 'live'))
  registerAtoms(source, main, 'live', ['selected'])
  assert.equal(atomAt(main, 'selected').version, '2.0.0')
  assert.equal(atomAt(dev, 'selected').version, '2.0.0-pre')
  assert.deepEqual(atomAt(dev, 'unrelated'), unrelated)
  assert.deepEqual(atomAt(main, 'unrelated'), unrelated)
})

test('dev assembles every committed atom and list into one signed index.json', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dev-index-'))
  const source = mkdtempSync(join(tmpdir(), 'candidate-source-'))
  const { privateKey, publicKey } = await generateKey({ type: 'ecc', userIDs: [{ name: 'fixture' }], format: 'armored' })
  const publisher = await builder.publicKeyFingerprint(publicKey)
  stageAtom(source, atom('candidate', '2.0.0-pre', 'prerelease'))
  registerAtoms(source, directory, 'prerelease', ['candidate'])
  const candidate = atomAt(directory, 'candidate')
  const index = await assembleSignedIndex(directory, [atom('incumbent', '1.0.0'), candidate], [], publisher, [], privateKey, builder)
  const bytes = readFileSync(join(directory, 'index.json'))
  const signature = readFileSync(join(directory, 'index.json.sig'), 'utf8')
  assert.deepEqual(index.plugins.map((entry) => entry.name), ['candidate', 'incumbent'])
  assert.equal(existsSync(join(directory, 'prerelease-index.json')), false)
  assert.equal(existsSync(join(directory, 'draft-index.json')), false)
  assert.equal(await builder.verifyDetached(bytes, signature, publicKey), true)
  assert.equal(await builder.verifyDetached(Buffer.concat([bytes, Buffer.from(' ')]), signature, publicKey), false)
})

test('registration refuses a candidate publisher change before replacing the incumbent', () => {
  const source = mkdtempSync(join(tmpdir(), 'publisher-source-'))
  const target = mkdtempSync(join(tmpdir(), 'publisher-target-'))
  const incumbent = atom('selected', '1.0.0')
  writeFileSync(join(target, 'selected.atom.json'), JSON.stringify(incumbent))
  stageAtom(source, { ...atom('selected', '2.0.0-pre', 'draft'), publisher: ANOTHER_PUBLISHER })
  assert.throws(() => registerAtoms(source, target, 'draft', ['selected']), /publisher identity changed/)
  assert.deepEqual(atomAt(target, 'selected'), incumbent)
})

test('registration and the signed index keep the build fingerprint the atom carries', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'fingerprint-index-'))
  const source = mkdtempSync(join(tmpdir(), 'fingerprint-source-'))
  const fingerprint = 'b'.repeat(64)
  const { privateKey, publicKey } = await generateKey({ type: 'ecc', userIDs: [{ name: 'fixture' }], format: 'armored' })
  stageAtom(source, { ...atom('candidate', '2.0.0-pre', 'prerelease'), fingerprint })
  registerAtoms(source, directory, 'prerelease', ['candidate'])
  assert.equal(atomAt(directory, 'candidate').fingerprint, fingerprint)
  const publisher = await builder.publicKeyFingerprint(publicKey)
  await assembleSignedIndex(directory, [atomAt(directory, 'candidate')], [], publisher, [], privateKey, builder)
  const signedIndex = JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8'))
  assert.equal(signedIndex.plugins[0].fingerprint, fingerprint)
})

test('a same-version rebuild with a new fingerprint replaces the incumbent atom', () => {
  const source = mkdtempSync(join(tmpdir(), 'rebuild-source-'))
  const target = mkdtempSync(join(tmpdir(), 'rebuild-target-'))
  const rebuildFingerprint = 'c'.repeat(64)
  writeFileSync(join(target, 'selected.atom.json'), JSON.stringify({ ...atom('selected', '2.0.0'), fingerprint: 'a'.repeat(64) }))
  stageAtom(source, { ...atom('selected', '2.0.0', 'live'), fingerprint: rebuildFingerprint })
  registerAtoms(source, target, 'live', ['selected'])
  assert.equal(atomAt(target, 'selected').fingerprint, rebuildFingerprint)
})

test('registration accepts a Staging build number -pre.N and refuses it as Live', () => {
  const source = mkdtempSync(join(tmpdir(), 'build-number-source-'))
  const target = mkdtempSync(join(tmpdir(), 'build-number-target-'))
  stageAtom(source, atom('selected', '2.0.0-pre.3', 'prerelease'))
  registerAtoms(source, target, 'prerelease', ['selected'])
  assert.equal(atomAt(target, 'selected').version, '2.0.0-pre.3')
  stageAtom(source, atom('selected', '2.0.0-pre.3', 'live'))
  assert.throws(() => registerAtoms(source, target, 'live', ['selected']), /version\/kind mismatch/)
})
