// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Prints the fingerprint of the armored public key file given as the argument, or fails when the file
// is not exactly one public key. submit-atoms.sh compares keys by fingerprint with it, so the same key
// saved again with other armor headers or line endings still matches the one in the bucket.
import { readFileSync } from 'node:fs'
import { solePublicKeyFingerprint } from './submission-package.mjs'

const keyFile = process.argv[2]
const fingerprint = await solePublicKeyFingerprint(readFileSync(keyFile, 'utf8'))
if (fingerprint === null) {
  console.error(`${keyFile} is not exactly one armored public key`)
  process.exit(1)
}
console.log(fingerprint)
