# 001 — Release state of 0.4.0

Recorded 2026-12-30. No tag, release or workflow was changed.

- npm serves `music2-gen` 0.4.0. GitHub has only the v0.3.0 tag and release.
- Release workflow run 36724989784 (2026-09-30) for 0.4.0 passed build and approval, and its publish step failed. The logs have expired, so the cause is unknown.
- The package appeared on npm at 14:17 UTC the same day without provenance, so it was published by hand.
- Nobody created the tag and the GitHub release afterwards. The workflow never creates them.
- The published 0.4.0 files match `main` at aba897a apart from `dist`.
