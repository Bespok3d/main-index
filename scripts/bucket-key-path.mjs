// SPDX-FileCopyrightText: Copyright (C) 2026 unlucio and the Bespok3d contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
// Prints where the key bucket keeps the publisher key of the account given as the argument.
// submit-atoms.sh adds a key there, and the submission check looks for it there, so both take the path
// from this one place.
import { bucketKeyPath } from './submission-files.mjs'

console.log(bucketKeyPath(process.argv[2]))
