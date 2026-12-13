# main-index

[![licence](https://img.shields.io/badge/licence-AGPL--3.0-blue)](LICENSE)
[![release](https://img.shields.io/github/v/release/Bespok3d/main-index)](https://github.com/Bespok3d/main-index/releases)
![stock firmware](https://img.shields.io/badge/stock%20firmware-no%20flashing-brightgreen)

[Website](https://bespok3d.app/) · [Docs](https://bespok3d.app/docs/) · [Release announcements](https://bespok3d.app/docs/releases/)

The official **Bespok3d** plugin list. The app fetches `index.json` from this repo and browses the
catalog from it (no `.b3` download until install). It is a static, federated registry: the app fetches
one index of lists, follows each list to its atoms, and never trusts an unsigned pair.

## How it works

The list is **assembled from atoms**, not hand-edited:

```text
atoms/<name>.atom.json   one catalog entry per plugin, written by that plugin's repo CI
scripts/assemble.mjs     reads all atoms, resolves cross-plugin deps, emits index.json
scripts/verify-index.mjs proves index.json.sig checks out over index.json (the app refuses a pair that does not)
scripts/verify-lists.mjs fetches every sub-list this index links to and checks its published signature
index.json               the published catalog the app loads (generated; do not hand-edit)
```

Each atom carries a raw `require` (the services the plugin needs). `assemble.mjs` builds a
service-provider map across all atoms AND across the plugins the referenced sub-lists publish, then
resolves each plugin's `deps` (store ids) and writes `index.json`. The sub-lists are read because a
plugin here can require a service a plugin in a sub-list provides (every feature plugin requires a
door from the `u1-base` list), and the atoms alone cannot name that provider. A require nothing
provides STOPS the assembly: a dep is a store plugin id, so writing the service name there would
publish a package name no registry can serve and make every plugin behind it un-installable. The
resolution itself is the `b3-builder` core's, imported, so the two assemblers cannot drift apart.
Required packages from org-owned sub-lists are also copied into the signed root from their published
entries, including their download URLs and transitive dependencies. An RFID install can therefore
find its U1 base packages even when the app cannot fetch that sub-list separately; assembly refuses
an entry whose required package has no published archive. The sub-list remains linked in `lists`.
A Live plugin CI opens an atom PR against `main` and merges it once the submission check passes. A
draft or prerelease opens an atom PR against `dev`; after merge the same `assemble-index` workflow
signs `dev/index.json`. Live reads `main/index.json`; Staging reads `main/index.json` and
`dev/index.json` as a separate source. Neither index filters by channel or release kind: both carry
plugins on all five channels (`lts`, `stable`, `rc`, `testing`, `experiment`). Choose Live when the
plugin needs only its author and its users, even an experiment. Choose Staging when the plugin needs
something Live does not support yet, such as running as root or patching a binary; it goes to Live
when the Staging release goes live.

Adding/updating a plugin = a change to one `atoms/<name>.atom.json` (the org's plugin CIs register
theirs from a branch of this repository; contributors submit theirs from a fork by pull request). Atom sub-categorization may be
introduced later; for now they live flat under `atoms/`.

## Atom registration

Plugin authors outside the org: [CONTRIBUTING.md](CONTRIBUTING.md#submit-a-plugin) has the whole
path, from signing key to merged pull request. Help is on the
[Bespok3d Discord](https://discord.gg/ErHMzNCHrE).

The [register-atoms Action](.github/actions/register-atoms/action.yml) registers the `selected-ids`
from the finalized `*.atom.json` files in `atoms-dir` (default `dist`). `release-kind` picks the
branch on both paths: `live` targets `main`, `prerelease` targets `dev`. `draft` targets `dev` on the
direct path only; the pull-request path refuses it, since nobody else can download a draft.
`submission: direct` is the default maintainer path and requires `token` with contents write and pull
requests write on this repository. It pushes a branch here and opens a PR: a candidate's PR to `dev`
waits for a maintainer, and a Live release's PR to `main` is merged by the release itself once the
`submission` check is green on it, so nothing reaches the Live catalog unchecked and nobody has to
click merge. A PR into `dev` reports its own `submission-dev` check, so it cannot stand in for that
one. The token is sent to git as an auth header, never written into a URL.
`submission: pull-request` requires only `contributor-token`, a classic token owned by the publisher;
do not pass the maintainer `token`. The Action finds that account's fork of this repository by its
parent, or creates one, validates the prospective index assembly and pushes a branch named
`atom-submission/<source-owner>-<source-repo>-<release-kind>-<plugin names>`, so a rerun updates the
same PR. Its commit is signed off. An unchanged atom set produces no PR.

A submission PR changes only `atoms/*.atom.json`, plus `keys/<account>-publisher.pub.asc` on a first
submission through the key bucket. It never includes a package, a generated `index.json`, or a
signature. The `prospective-tier-assembly` check assembles a temporary unsigned index to catch
unresolved services. The `submission-check` workflow runs this repository's own code on every PR
from a fork: it checks the changed files, each atom's publisher, release and conflicts, the package
signature against the publisher's key, that the atom carries exactly the fields the builder writes from
its signed package, as the package says them (so it cannot claim a service, drop a dependency or hide
a root flag), and that no two plugins, in the index or in the PR, provide the same service. A PR of
this repository into `main` that the release token's account (the `MAIN_INDEX_TOKEN_LOGIN` repository
variable) opened or last changed is an org release and gets a stricter check. While that variable is
unset, every PR of this repository into `main` gets it. Such a PR may only add or change
`atoms/*.atom.json` and `lists/<repo>.json`, every atom must name the Bespok3d list key as publisher
and carry a plain version newer than the listed one, every atom but a collection, which has no
package of its own, must point to a Bespok3d release whose package that key signed, and every list
reference must point to the latest release of the org repository it is named after. Any other PR
from a branch of this repository is maintainer work and is merged by a person. The signed index is
published only after an accepted atom reaches upstream `main` or `dev`.

`index.json` is published with a detached signature (`index.json.sig`) made by the org registry key,
whose public half is committed at `keys/bespok3d-list.pub.asc` and pinned in the app. The app checks
that signature before it shows anything from this list, so index and signature are one artifact: an
index committed without re-signing it reads as tampering, not as an unsigned list.

The [publish-index workflow](.github/workflows/publish-index.yml) assembles, signs and commits one
branch's index for both the assemble and the re-sign workflows, in four jobs. The first installs the
tooling from `package-lock.json` with `npm ci --ignore-scripts` and assembles the unsigned index. The
second is the only job that holds `REGISTRY_SIGNING_KEY`: it checks out nothing and installs nothing,
and signs the handed-over bytes with the runner's own gpg, so no dependency of this repository can
ever read the key. The third verifies the pair against `keys/` with read-only access and refuses a
pair that does not check out. The fourth is the only job that may write: it commits the verified pair
and installs nothing, so no dependency ever holds that token either. Every action in every workflow
is pinned to a full commit SHA.

## Local

```sh
npm ci --ignore-scripts          # the builder and tooling, exactly as package-lock.json pins them
node scripts/assemble.mjs        # rebuild index.json from atoms/ (signed only if REGISTRY_SIGNING_KEY is set)
node scripts/verify-index.mjs    # prove index.json.sig checks out over index.json
node --test scripts/*.test.mjs   # the repo's own tests

# Every sub-list this index links to, checked the way the app checks it. The token goes to the GitHub
# API alone, for a list named by a github: ref; a release-asset list is read without it.
GITHUB_TOKEN=$(gh auth token) node scripts/verify-lists.mjs
```

## Licence

Copyright (C) 2026 unlucio and the Bespok3d contributors

This program is free software: you can redistribute it and/or modify it under the terms of the GNU
Affero General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero
General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program. If
not, see <https://www.gnu.org/licenses/>. The full text is in [LICENSE](LICENSE).

Bespok3d is a project of the Bespok3d Organisation, which is not a legal entity. Copyright is held by
the individual authors named above.

## Questions and help

Talk about Bespok3d on the [Bespok3d Discord](https://discord.gg/ErHMzNCHrE).
Botspok3d is there: it knows all the docs, answers questions, helps sort issues and reports bugs.

## Support this project

Bespok3d is built and maintained in the open, on stock printer firmware. If it saved you an
afternoon, you can [buy me a coffee](https://buymeacoffee.com/unlucio).

## Release branches

`main` is the Live index and `dev` is the Staging index. Both hold every channel. A package belongs
on Staging only when it needs something the live Bespok3d infrastructure does not support yet. It
stays on Staging until the Staging release goes live, then is released again with a plain version on
Live.

Assembly emits and signs the same `index.json` on `main` and `dev`, from that branch's atoms and
lists. `release_kind` records how the unit was published on GitHub; it never filters the catalog.
The `channel` says how stable a plugin is and never picks the list. `verify-index.mjs` verifies the detached
signature over the exact assembled bytes on either branch.

Registration accepts `release-kind` and explicit `selected-ids`, reads only those unit atoms and
writes the selected `<unit>.atom.json` on the chosen branch. A Staging package cannot overwrite its
incumbent Live atom on `main`. A Staging atom's version ends in `-pre`, or in `-pre.N` when it
carries a build number; a Live atom's version is plain.
Staging registration opens a PR to `dev`; the PR workflow validates its prospective index, and
merging triggers signed dev assembly. `MAIN_INDEX_TOKEN` needs contents write and pull requests
write for this step. Live registration opens a PR to `main` the same way and merges it once the
`submission` check passes on its head commit. That check holds only while a ruleset on `main` requires
it, so the same token cannot merge or push around it. Such a ruleset also refuses the signed index
the publish workflow pushes with the workflow's own token, which no ruleset can let past, so the index
must first be pushed by a GitHub App the ruleset lets past.
Draft-to-prerelease updates the same dev atom. Retries retain unrelated units and the publisher
identity. Co-repositories keep their Live sub-list and register selected Staging atoms on dev.

The PR assembly workflow checks the proposed atom set in the dev catalog without publication
credentials; fixture tests use throwaway keys to verify its signature. Final public tooling pins
must be available before consumer publication.
