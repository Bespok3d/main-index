// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The written-out list signer fingerprint must stay the fingerprint of the committed list key.
// Run with: node --test scripts/list-signer.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { importBuilderCore } from './assemble.mjs'
import { LIST_SIGNER_FINGERPRINT } from './list-signer.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

test('the written-out list signer is the committed list key', async () => {
  const listKey = await readFile(join(repoRoot, 'keys', 'bespok3d-list.pub.asc'), 'utf8')
  const builder = await importBuilderCore()
  assert.equal(await builder.publicKeyFingerprint(listKey), LIST_SIGNER_FINGERPRINT)
})
