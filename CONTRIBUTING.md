# Contributing

Thanks for working on `main-index`, the Bespok3d org's published plugin index. It is a static,
federated registry: it lists the plugin lists, each list points to its atoms, and the desktop app
follows that chain to discover installable packages. See [README.md](README.md) for the shape and how
it is assembled.

## Before you write code

Read [CLAUDE.md](CLAUDE.md). It is the contract for changes here: the non-negotiables (RULE ZERO: no
em-dash or en-dash; every identifier carries domain meaning; nesting beyond one level is suspicious),
and the working procedure. If you use an AI assistant, point it at that file; `AGENTS.md` sends
non-Claude tools there too.

Most of what lands here is generated. A plugin repo's CI registers its list through the index's
Action; you rarely hand-edit `index.json` or the assembled lists. If you are adding a list source or
changing how the index assembles, that is the code to touch, and it ships with a test.

## Submit a plugin

You can list your own plugin here without any access to this repository. Your release workflow
builds and signs the plugin, then opens a pull request from your fork. A maintainer reviews it and
merges it. Nothing in it is written by hand.

### What you need

1. **A plugin repository on GitHub that releases a signed `.b3`.** Keep it public: the app and the
   check below download the package from your release. The index does not list an unsigned
   package, because the app would install it as unknown.
2. **A signing key.** Make one and store it as the Actions secret `REGISTRY_SIGNING_KEY` with the
   builder's [signing guide](https://github.com/Bespok3d/b3-builder/blob/main/doc/signing-a-plugin.md).
3. **Your public key, published under the same GitHub account as the release.** The app looks for it
   there. Use one of these:
   - A public repository named `bespok3d-publisher` in your account, holding your public key at
     `keys/<fingerprint in lowercase>/key.asc`.
   - Or the key bucket in this repository. Commit your public key to your plugin repository and pass
     its path as `publisher-key-file`. Your first pull request then adds it as
     `keys/<your account in lowercase>-publisher.pub.asc`. Export it with
     `gpg --armor --export <fingerprint>`.
4. **A token to open the pull request.** Create a personal access token (classic) with the
   `public_repo` and `workflow` scopes, and save it in your plugin repository as the Actions secret
   `CONTRIBUTOR_TOKEN`. A fine-grained token does not work here. GitHub's docs say so:
   - "Each token is limited to access resources owned by a single user or organization."
   - "Only personal access tokens (classic) have write access for public repositories that are not
     owned by you."
   - `public_repo` "Limits access to public repositories. That includes read/write access to code,
     commit statuses, repository projects, ..." It lets the token create your fork and open the pull
     request.
   - `workflow` "Grants the ability to add and update GitHub Actions workflow files." The branch is
     cut from this repository, so it can carry workflow files newer than your fork has, and GitHub
     refuses that push without this scope.

   The token never gets write access to `Bespok3d/main-index`. Do not pass the Action's `token`
   input: that one is for the org's own repositories.

### The release workflow

This is the whole workflow for one plugin at the root of your repository. For a repository of
plugin folders, the [builder guide](https://github.com/Bespok3d/b3-builder/blob/main/doc/publishing-a-plugin.md)
shows the differences. Replace each `<...-sha>` with a full commit SHA you reviewed, and use the same
`main-index` commit in both places. Tag each release `plugin-<name>-v<version>`.

```yaml
name: release
on:
  push:
    tags: ['plugin-*-v*']

jobs:
  release:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@<checkout-sha>
        with:
          fetch-depth: 0
      - id: kind
        run: |
          if [[ "$GITHUB_REF_NAME" =~ -pre(\.[1-9][0-9]*)?$ ]]; then kind=prerelease; else kind=live; fi
          echo "kind=$kind" >> "$GITHUB_OUTPUT"
      - id: release
        uses: Bespok3d/b3-builder@<builder-sha>
        with:
          unit: plugin
          atom-repo: ${{ github.repository }}
          signing-key: ${{ secrets.REGISTRY_SIGNING_KEY }}
          selected-ids: ''
          release-kind: ${{ steps.kind.outputs.kind }}
          register-commit: <main-index-sha>
      - uses: Bespok3d/main-index/.github/actions/register-atoms@<main-index-sha>
        if: ${{ steps.release.outputs.publish == 'true' }}
        with:
          submission: pull-request
          contributor-token: ${{ secrets.CONTRIBUTOR_TOKEN }}
          selected-ids: ${{ steps.release.outputs.selected-ids }}
          release-kind: ${{ steps.release.outputs.release-kind }}
          atoms-dir: dist
          # Only with the key bucket, on your first submission:
          # publisher-key-file: keys/publisher.pub.asc
```

`selected-ids` stays empty: the builder reads the plugin from the tag. The `kind` step makes a
version ending in `-pre` or `-pre.N` a prerelease and any other version Live.

Do not edit the atom the builder writes: it lists only what your signed manifest says. A homepage or
licence link goes in the manifest as `homepage` or `license` (a full URL). One added to the atom by
hand is refused.

### Live or Staging: you choose

Both lists carry every channel (`lts`, `stable`, `rc`, `testing`, `experiment`). The channel says
how stable the plugin is. The list says where it can run.

- Live: the plugin needs only you and its users. An experiment goes here too. A normal release (any
  version without `-pre`) opens its pull request against `main`.
- Staging: the plugin needs something Live does not support yet, for example a service that runs as
  root or a patched binary. A version ending in `-pre` or `-pre.N` opens its pull request against
  `dev`. It is built and checked in the Staging app. When the Staging release goes live, release the
  plugin again with a plain version to move it to Live.
- Do not use a draft release. GitHub shows drafts only to people with write access to your
  repository, so nobody else can download it. The Action refuses to submit one.

### What happens to the pull request

The Action creates your fork the first time, or reuses the one you have, whatever its name. It
checks that the index still assembles with your atom, commits it with a sign-off, pushes a branch
named after your repository, release kind and plugins, and opens the pull request. Running it again
for the same release updates the same pull request instead of opening another one.

The pull request changes only `atoms/<name>.atom.json`, plus your key file on a first submission
through the bucket. Then the `submission-check` workflow checks it. It runs this repository's own
code and only reads your files. It refuses the pull request when:

- it changes anything else, deletes a file, or replaces a key already here;
- an atom is a collection or an adapter (only plugins can be submitted);
- the publisher is not your full key fingerprint, is the Bespok3d list key, or differs from the
  publisher the plugin is already listed under;
- `download_url` is not a release on GitHub written exactly as GitHub serves it, or is a Bespok3d
  release;
- the author is Bespok3d;
- your key cannot be found under that account, or the package is not signed by it;
- the package holds another plugin, version, publisher, source fingerprint or conflicts list than
  the atom says, or `conflicts` is not a list of plugin names;
- the atom carries a field the builder does not write from your signed package, or leaves out or
  changes a field the builder writes from it (what it provides and requires, its title, description,
  whether it runs as root, and the rest);
- `doc_url` or `changelog_url` is not text, or `release_kind` is not `live`, `prerelease` or `draft`
  as the version says;
- an added key file is not exactly one public key, or no atom in the pull request proves it is yours;
- the version is not `MAJOR.MINOR.PATCH` (with `-pre` or `-pre.N` for Staging), or is not newer than
  the version already listed, or a Staging version goes to `main`;
- a new plugin takes the name of a plugin already on a published list, or the plugin provides a
  service another plugin already provides, including another plugin in the same pull request.

The check runs again when you push a new commit or move the pull request to the other branch.

A maintainer then reviews the plugin and merges. The signed index is rebuilt after the merge. If a
check fails, fix your plugin, release again, and the same pull request is updated.

### Changing your key

A pull request never replaces a key that is already in the bucket, and a plugin already listed
cannot move to another publisher by pull request. Ask on the
[Bespok3d Discord](https://discord.gg/ErHMzNCHrE), and a maintainer changes it after checking with you.

## Develop

```sh
bash scripts/check.sh
```

Run it before every push; CI runs the same gate.

## Constraints

- The maintainer owns git history and releases; submit tooling changes as a pull request against `dev`.
  Plugin submissions target `main` or `dev` by release kind through the registration Action.
- Do not hand-edit generated index output to work around a bug; fix the assembler and let it regenerate.

## Signing off your work

Every commit must carry a `Signed-off-by` line. It is your statement that you wrote the change, or
that you otherwise have the right to contribute it, under the terms of the Developer Certificate of
Origin (<https://developercertificate.org/>). Git writes the line for you:

```sh
git commit -s -m "your message"
```

A pull request whose commits are not signed off cannot be merged.

## Licence

This repository is under the GNU Affero General Public License, version 3 or any later version. The
full text is in [LICENSE](LICENSE).

By contributing you agree that your contribution is licensed under those same terms. You keep the
copyright in what you write. There is no copyright assignment and no contributor licence agreement to
sign.

Questions while contributing? Ask on the [Bespok3d Discord](https://discord.gg/ErHMzNCHrE).
Botspok3d there knows all the docs and answers questions.
