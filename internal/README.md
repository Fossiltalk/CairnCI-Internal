# Internal-only material

Nothing under `internal/` is published. A release tag copies only the
allowlist in `.github/workflows/publish-tag.yml` to CairnCI-Public, and
`internal/` is not on it. Keep notes that name consumers, private repos or
work in progress here, never under `docs/`, which holds the public docs.

- `dogfood/`: failures found while running CairnCI as a real consumer
  pipeline, and the handoff for fixing them.
