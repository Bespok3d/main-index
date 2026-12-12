#!/usr/bin/env node
// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Check an adapter package the way the app checks it on every load, before it is listed here: the
// manifest signature against the org key, every member's sha256 against the signed files list, and no
// member the list does not name. An adapter is code the app runs to set a printer up, so the index must
// never offer one the app would then refuse. Run by hand:
// `node scripts/verify-adapter.mjs <package.b3> <name> <version>`.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import { importBuilderCore } from './assemble.mjs'

const ORG_PUBLIC_KEY = join('keys', 'bespok3d-list.pub.asc')
const UNLISTED_BY_DESIGN = new Set(['manifest.json', 'manifest.json.sig'])

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function memberBytes(zip) {
  return new Map(zip.getEntries().filter((entry) => !entry.isDirectory).map((entry) => [entry.entryName, entry.getData()]))
}

function fileListProblem(manifest, members) {
  const listed = new Map((manifest.files ?? []).map((file) => [file.path, file.sha256]))
  const unlisted = [...members.keys()].find((path) => !UNLISTED_BY_DESIGN.has(path) && !listed.has(path))
  if (unlisted !== undefined) return `${unlisted} is in the package but not in its signed files list`
  const mismatched = [...listed].find(([path, sha256]) => !members.has(path) || sha256Hex(members.get(path)) !== sha256)
  if (mismatched !== undefined) return `${mismatched[0]} does not match its signed sha256`
  return null
}

function clientProblem(manifest, members) {
  if (typeof manifest.client !== 'string' || !manifest.client.startsWith('files/')) return 'the manifest names no client under files/'
  if (!members.has(manifest.client)) return `the client ${manifest.client} is not in the package`
  return null
}

function adapterManifestProblem(manifest, members, expected) {
  if (manifest.kind !== 'adapter') return 'the package is not an adapter'
  if (String(manifest.name) !== expected.name) return `the package is ${manifest.name}, not ${expected.name}`
  if (String(manifest.version) !== expected.version) return `the package is version ${manifest.version}, not ${expected.version}`
  if (!Number.isInteger(manifest.sdk_version) || manifest.sdk_version < 1) return 'the manifest carries no valid sdk_version'
  return clientProblem(manifest, members) ?? fileListProblem(manifest, members)
}

// Why the app would refuse this adapter package, or null when it would load it. `expected` is the
// { name, version } the index lists it under.
export async function adapterPackageProblem(packageBytes, armoredPublicKey, builder, expected) {
  const members = memberBytes(new AdmZip(packageBytes))
  const manifestBytes = members.get('manifest.json')
  const signature = members.get('manifest.json.sig')
  if (manifestBytes === undefined || signature === undefined) return 'the package carries no signed manifest'
  if (!(await builder.verifyDetached(manifestBytes, signature.toString('utf8'), armoredPublicKey))) return 'the manifest signature does not check out against the org key'
  return adapterManifestProblem(JSON.parse(manifestBytes.toString('utf8')), members, expected)
}

async function main() {
  const [packagePath, name, version] = process.argv.slice(2)
  if (version === undefined) throw new Error('usage: verify-adapter.mjs <package.b3> <name> <version>')
  const repoDir = join(dirname(fileURLToPath(import.meta.url)), '..')
  const armoredPublicKey = await readFile(join(repoDir, ORG_PUBLIC_KEY), 'utf8')
  const problem = await adapterPackageProblem(await readFile(packagePath), armoredPublicKey, await importBuilderCore(), { name, version })
  if (problem === null) return
  process.stderr.write(`${packagePath}: ${problem}\n`)
  process.exit(1)
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('verify-adapter.mjs')) {
  main().catch((error) => {
    process.stderr.write(`verify-adapter failed: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  })
}
