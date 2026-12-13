# Index Changelog

What changed in the published plugin index. Entries are dated by the day the index was assembled and
published, not by the day a plugin released.

This file starts with the index as it stood for app alpha 33. Anything before that is in the git log.

---

## Unreleased

### Live releases are checked before they reach the Live list

A Live release of one of the org's own plugins used to write its entry straight into the Live list.
It now opens a pull request, and merges it itself only once the submission check has passed on it,
so no one has to click merge and nothing reaches the Live list unchecked. That check now also
covers every pull request into the Live list that the release's account opened or last changed:
such a pull request may only change plugin entries and sub-list links, every entry must name the
org key, and every plugin must point to an org release whose package that key signed. A release whose check cannot be read is not
merged either. The release's GitHub token
is no longer written into a git address, where a log could show it.

### The index signing key is kept away from downloaded code

The key that signs the index is now used in a job of its own that runs no code from this
repository or from npm, only GitHub's own pinned file transfer and the runner's gpg. The
tools that build the index install exactly the versions recorded in the repository, with their
install scripts switched off, and every GitHub Action is pinned to one exact commit. The test
workflows no longer get the signing key at all, and they can only read the repository. The job
that writes the signed index back into the repository runs no downloaded code either, and it
commits only the exact files the signing job signed.

### The submission check catches more

A submitted plugin's list of plugins it cannot run beside must now match its signed package, as it
does for its name and version. Two new plugins in one pull request can no longer claim the same
service, and a plugin can now hand a service to a new plugin in the same pull request. The check
now logs in to the GitHub API with the workflow's read-only access, so busy days no longer make it
fail on the API's limit for anonymous calls. The release action and the check now read the key
file's place from one spot, so they cannot drift apart.

A submitted plugin can no longer hide that it runs as root. The check now accepts only the fields
the builder writes from the signed package, and whether a plugin runs as root must match what that
package says.

### The sub-list check keeps its token to GitHub

The tool that checks every published sub-list sent its GitHub token to every host a list is served
from. It now sends the token only to the GitHub API, so a list served from anywhere else never sees it.

### The index repository points to the Discord

The README, the contributing guide and the issue page now link to the Bespok3d Discord, where
Botspok3d answers questions about the docs.

### Print Scheduler is listed by its atom on dev too

Print Scheduler stopped publishing a sub-list at 0.6.2: its releases carry an atom instead, and
`main` already lists it that way. `dev` still pointed at the old sub-list address, which answers 404
since the latest release has no `index.json`, so every candidate pull request against `dev` failed
its assembly check. `dev` now carries the same atom as `main`, and the old list ref and the test that
pinned it are gone.

### A Staging plugin can carry a build number

A Staging atom's version may now end in `-pre.N` (for example `1.2.3-pre.4`) as well as `-pre`.
Before, registration refused such an atom as a version that did not match its release kind.

### Anyone can submit a plugin by pull request

A plugin author outside the org can now list a plugin without any access to this repository. Their
release workflow uses the `register-atoms` Action with `submission: pull-request` and their own
token: it finds or creates their fork, whatever its name, checks that the index still assembles,
waits for a new fork to be ready, and opens a pull request. A Live release goes to `main`, a
prerelease to `dev`: the author decides. Running the release again updates the same pull request
instead of opening a new one. On a first submission it can also add the author's public key to the
key bucket. `CONTRIBUTING.md` walks an author through it, token included.

Every such pull request is checked by a new `submission-check` workflow before a maintainer merges
it. It refuses a pull request that touches anything but its atoms and a new key, claims the
Bespok3d key or a publisher that is not a full key fingerprint, names Bespok3d as the author, moves a
listed plugin to another publisher, points at a release outside GitHub or at an address GitHub would
read as another account's, or whose package is not signed by the key it names. It also refuses a
version that is not newer than the one listed, a Staging version sent to `main`, a package larger
than 256 MiB, a new plugin named like a plugin on a published list, and a plugin that provides a
service another plugin already provides. It runs again when the pull request is
moved to the other branch. Registration itself now refuses a publisher that is not a full key
fingerprint, and a pull request that claims the Bespok3d key. The Action refuses to submit a draft
release, which nobody else could download, and compares a key already in the bucket by fingerprint,
so the same key exported again still matches.

### The key bucket has a lookup contract

`keys/README.md` now states how a key registered here is found: `keys/<account-lowercased>-publisher.pub.asc`.
The app accepts such a key only when its own fingerprint equals the `publisher` the artifact declares
and the detached signature checks out over the exact served bytes.

---

## 2026-07-30

### A plugin repository can publish its list as a release asset

A sub-list used to be a file committed in its plugin repository, addressed as
`github:<owner>/<repo>/<path>`. It can now be an asset of the same release its `.b3` packages ship in,
addressed as `https://github.com/<owner>/<repo>/releases/latest/download/<file>`. Publishing a release
then writes nothing back into the plugin repository, and the address does not change when the next
release lands.

Both shapes are read, and the older one keeps working: a ref is only rewritten when its own repository
next releases.

Both readers of that address were taught the new shape at once, in one place:

- the assembler reads the owner off a ref to stamp trust, author and publisher. A list published from
  the `Bespok3d` account is stamped **project**; anything else is **community**. Before this, a release
  asset ref was unreadable and every org list published that way would have quietly dropped to
  **community**;
- the signing sweep reads the bytes actually served at that address, so it checks the signature over
  the same file a reader downloads.

### What the index lists

Ten sub-lists and ten shared packages. The shared packages moved:

| Package | Was | Now |
| --- | --- | --- |
| Camera HW Accel | 0.1.8 | 0.1.9 |
| Panda Breath | 0.1.0 | 0.1.1 |
| Remote Screen | 0.1.21 | 0.1.22 |
| RFID NTAG | 0.1.7 | 0.1.8 |

The other six are unchanged: Fluidd 0.1.4, Mainsail 0.1.5, Moonraker Auth 0.1.1, OctoEverywhere
0.1.1, Spoolman 0.1.29, Timelapse 0.1.1.
