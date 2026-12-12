# Index Changelog

What changed in the published plugin index. Entries are dated by the day the index was assembled and
published, not by the day a plugin released.

This file starts with the index as it stood for app alpha 33. Anything before that is in the git log.

---

## Unreleased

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

### Atoms can be submitted by pull request

Registering atoms used to need a token with write access to this repository. The `register-atoms`
Action now also takes `submission: pull-request`: a `contributor-token` owned by the publisher is
enough, and the Action forks this repository, checks the prospective assembly before anything is
written, pushes one run-specific branch to the fork and opens a pull request. The release kind
picks the branch as it does for the org: a Live release targets `main`, a prerelease or draft
targets `dev`. The `prospective-tier-assembly` check assembles every pull request to either branch
with no secrets. The direct maintainer path (`submission: direct`) is unchanged.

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
