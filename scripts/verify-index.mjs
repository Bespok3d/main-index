#!/usr/bin/env node
// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Check the published pair the way a reader checks it: the exact bytes of index.json, the detached
// signature sitting next to them, and the org public key checked in under keys/. The assemble run used to
// check only that a .sig EXISTED, which passes just as happily for a signature made over different bytes,
// and a signature that does not check out is a hard refusal in the app, not a downgrade. Runnable by hand
// (`node scripts/verify-index.mjs`) against a checkout, and run by the assemble workflow before it commits.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBuilderCore } from './assemble.mjs'

const ORG_PUBLIC_KEY = join('keys', 'bespok3d-list.pub.asc')

export async function verifyPublishedIndex(repoDir, builder, filename = 'index.json') {
  const servedBytes = await readFile(join(repoDir, filename))
  const armoredSignature = await readFile(join(repoDir, `${filename}.sig`), 'utf8')
  const armoredPublicKey = await readFile(join(repoDir, ORG_PUBLIC_KEY), 'utf8')

  return builder.verifyDetached(servedBytes, armoredSignature, armoredPublicKey)
}

// Why the app would refuse this index as expired, or null when it would not. An index signed before
// expiry existed carries no `expires` and stays readable. A run that would publish an index the app
// already refuses must fail here, not in every user's store.
export function indexExpiryProblem(index, now) {
  if (index.expires === undefined) return null
  const expiresAt = Date.parse(index.expires)
  if (Number.isNaN(expiresAt)) return `expires is not a date: ${index.expires}`
  if (expiresAt <= now.getTime()) return `the index expired at ${index.expires}`

  return null
}

async function expiryProblems(repoDir, filenames) {
  const indexes = await Promise.all(filenames.map((filename) => readFile(join(repoDir, filename), 'utf8').then(JSON.parse)))
  return indexes.map((index) => indexExpiryProblem(index, new Date())).filter((problem) => problem !== null)
}

export function verificationFiles(args) {
  if (args.length === 0) return ['index.json']
  throw new Error('usage: verify-index.mjs')
}

async function main() {
  const scriptDir = dirname(fileURLToPath(import.meta.url))
  const repoDir = join(scriptDir, '..')
  const builder = await importBuilderCore()
  const filenames = verificationFiles(process.argv.slice(2))
  const verified = (await Promise.all(filenames.map((filename) => verifyPublishedIndex(repoDir, builder, filename)))).every(Boolean)
  if (!verified) {
    process.stderr.write(`requested index signatures do not check out against ${ORG_PUBLIC_KEY}\n`)
    process.exit(1)
  }
  const problems = await expiryProblems(repoDir, filenames)
  if (problems.length > 0) {
    process.stderr.write(`${problems.join('\n')}\n`)
    process.exit(1)
  }
  process.stdout.write(`requested indexes verify against ${ORG_PUBLIC_KEY}\n`)
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('verify-index.mjs')) {
  main().catch((error) => {
    process.stderr.write(`verify-index failed: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  })
}
