// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The assembler maps every required service to the first plugin that provides it, and the atoms come
// before the published lists. A submitted atom that claimed a service another plugin already provides
// would take that service over for every plugin that requires it, and one named like a plugin on a list
// would stand in for it. Both are refused here, against the target branch and the lists it points at.
import { jsonOrNull } from './json-or-null.mjs'
import { SERVED_LIST_HEADERS, servedListUrl } from './list-ref-url.mjs'
import { atomNameOfPath } from './submission-files.mjs'
import { fileAt, filesIn } from './submission-git.mjs'
import { fetchBytes } from './submission-package.mjs'

// The services an atom or a list's plugin provides, or null when its provides is not a list of them.
export function providedServices(plugin, builder) {
  const provides = plugin?.provides ?? []
  if (!Array.isArray(provides)) return null
  try {
    return provides.map(builder.serviceName)
  } catch {
    return null
  }
}

function atomProviderAt(context, sha, path) {
  const atom = jsonOrNull(fileAt(context.repoDir, sha, path))
  return { name: atom?.name, provides: providedServices(atom, context.builder) ?? [] }
}

// The target branch's atoms this pull request leaves as they are; the ones it changes count as submitted.
function untouchedAtomProviders(context, submittedAtomPaths) {
  const atomPaths = filesIn(context.repoDir, context.baseSha, 'atoms').filter((path) => atomNameOfPath(path) !== null && !submittedAtomPaths.includes(path))
  return atomPaths.map((path) => atomProviderAt(context, context.baseSha, path))
}

function servedUrlOf(listRef) {
  try {
    return servedListUrl(String(listRef?.url))
  } catch {
    return null
  }
}

function listPlugins(listBytes, builder) {
  const plugins = jsonOrNull(listBytes === null ? '' : listBytes.toString('utf8'))?.plugins
  if (!Array.isArray(plugins)) return null
  return plugins.map((plugin) => ({ name: plugin?.name, provides: providedServices(plugin, builder) ?? [] }))
}

async function listProvidersAt(context, path) {
  const servedUrl = servedUrlOf(jsonOrNull(fileAt(context.repoDir, context.baseSha, path)))
  const listBytes = servedUrl === null ? null : await fetchBytes(servedUrl, context.fetchImpl, SERVED_LIST_HEADERS)
  const plugins = listPlugins(listBytes, context.builder)
  return plugins === null ? { path, plugins: [], problem: `${path}: the published list cannot be read, so the services a submission provides cannot be checked` } : { path, plugins }
}

// The plugins already listed: the target branch's atoms and every published list's plugins, plus a
// problem for each list that cannot be read, so a check that could not see a list never passes. The
// atoms this pull request submits come too, so two of them cannot claim the same service.
export async function listedProviders(context, submittedAtomPaths) {
  const listPaths = filesIn(context.repoDir, context.baseSha, 'lists').filter((path) => path.endsWith('.json'))
  const lists = await Promise.all(listPaths.map((path) => listProvidersAt(context, path)))
  return {
    atoms: untouchedAtomProviders(context, submittedAtomPaths),
    listed: lists.flatMap((list) => list.plugins),
    submitted: submittedAtomPaths.map((path) => atomProviderAt(context, context.headSha, path)),
    problems: lists.flatMap((list) => (list.problem === undefined ? [] : [list.problem])),
  }
}

function takenServices(services, otherPlugins) {
  return services.filter((service) => otherPlugins.some((plugin) => plugin.provides.includes(service)))
}

// Why this atom may not provide what it provides or carry its name, or null. `isNew` is true when the
// target branch lists no atom of this name yet.
export function serviceProblem(atom, isNew, providers, builder) {
  const services = providedServices(atom, builder)
  if (services === null) return 'provides is not a list of services'
  if (isNew && providers.listed.some((plugin) => plugin.name === atom.name)) return `the name ${atom.name} is already taken by a plugin on a published list`
  const otherPlugins = [...providers.atoms, ...providers.listed, ...providers.submitted].filter((plugin) => plugin.name !== atom.name)
  const taken = takenServices(services, otherPlugins)
  return taken.length === 0 ? null : `it provides ${taken.join(', ')}, which another plugin already provides`
}
