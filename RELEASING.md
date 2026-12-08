# Releasing

Releases are made from `master` by a maintainer. CI and the publish workflow verify the package; the publish workflow creates an idempotent GitHub Release with the versioned submission ZIP. npm publishing remains an explicit maintainer action.

## Pre-release checklist

1. `CHANGELOG.md` has an entry for every user-visible change.
2. `package.json` version follows `VERSIONING.md`.
3. `README.md`, `README.en.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `SECURITY.md`, `PRIVACY.md`, `SUPPORT.md`, `TERMS.md`, `docs/FAQ.md`, `docs/SUBMISSION.md`, and `CONTRIBUTING.md` are current.
4. `npm run check` passes locally, including the versioned submission ZIP.
5. `npm run repo:plugin-check` passes and `npm pack --dry-run` includes `dist/index.js`, `dist/infra/templates/board.html`, `dist/infra/templates/excalidraw/index.css`, `dist/infra/templates/excalidraw/excalidraw-app.js`, `scripts/doctor.mjs`, `README.md`, `LICENSE`, `CHANGELOG.md`, `SECURITY.md`, `PRIVACY.md`, `SUPPORT.md`, and `TERMS.md`.
6. CI passes on Node 20, 22, and 24.
7. `plugins/doodle/.codex-plugin/plugin.json` matches the package version; `package.json` description/keywords stay the canonical GitHub About text and topics (guarded by `scripts/repo-check.mjs`).

## Release steps

1. Merge the reviewed release changes into `master`.
2. If a tag is not already present, push the versioned `vX.Y.Z` tag from `master`. `.github/workflows/publish-release.yml` also creates and pushes the tag itself when it is missing, so a tag created by that workflow does not re-trigger `.github/workflows/release.yml`; verify the tag contents locally with a detached worktree plus `npm run check` in that case.
3. `.github/workflows/release.yml` runs the full check and package dry-run for a manually pushed tag.
4. `.github/workflows/publish-release.yml` runs on `master` after a full `npm run check`, creates the GitHub Release from the matching `CHANGELOG.md` section when absent, and attaches the versioned submission ZIP. It leaves existing releases unchanged; `workflow_dispatch` can retry with an explicit tag.
5. Publish to npm only through an explicit maintainer action with a valid npm credential or the configured release environment. A bypass-2FA token can stage the package but `npm stage approve` still requires one OTP or web proof of presence; keep the `npx -y doodle-mcp` documentation honest until `npm view doodle-mcp@<version> version` resolves. Verify each new version with `npm view doodle-mcp@<version> version`, the `latest` dist-tag, and one clean `npm exec --yes doodle-mcp` startup before announcing it.
6. Verify that `npm run setup:codex -- --dry-run`, `npm view doodle-mcp@<version> version`, one `npx -y doodle-mcp` startup, `npm run doctor`, the release asset, and the changelog version all pass or match the published package.

## Rollback

npm does not allow replacing a published version. Fix forward with a patch release and document security-relevant incidents in `CHANGELOG.md` and `SECURITY.md`.

## Public plugin directory

The repository ZIP and HTTPS policy URLs prepare the package, but public local-MCP directory publication still requires an allowlisted submitting organization, verified developer identity, portal submission, policy attestations, clean desktop testing, and approval. See `docs/SUBMISSION.md`.
