// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// The submission check reads files and downloads it did not write, so text that is not JSON is a
// finding to report, never a crash.
export function jsonOrNull(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
