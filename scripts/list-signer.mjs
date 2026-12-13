// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The fingerprint of keys/bespok3d-list.pub.asc, the key that signs this index. The app shows any entry
// declaring it as an official Bespok3d plugin, so a contributor submission must never declare it.
// Written out here because the registration script runs from the action checkout, where no package is
// installed to read the key with; list-signer.test.mjs fails the moment the two disagree.
export const LIST_SIGNER_FINGERPRINT = '679939555819fb5f6423dc68c4388e76bfa9b4e0'
