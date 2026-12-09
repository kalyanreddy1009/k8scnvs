# Releasing k8scnvs

Releases are automatic. Every push to `main` runs `.github/workflows/release.yml`. Conventional Commits decide the version, and the workflow publishes the Docker image, a git tag, a GitHub Release and refreshed docs.

## Commit types and version bumps

The bump is computed from every commit since the latest `vX.Y.Z` tag (`scripts/release/conventional.mjs`).

| Commit | Bump |
| --- | --- |
| `type!:` subject, or a `BREAKING CHANGE:` footer | major |
| `feat` | minor |
| `fix`, `perf` | patch |
| `docs`, `test`, `ci`, `chore`, `refactor`, `style`, `build` only | no release |

The highest bump wins. Commits starting with `chore(release):` are ignored. The first release is **v1.0.0** and happens when there is no tag yet and at least one commit.

Preview locally: `npm run release:next-version`.

## What happens on merge

1. `quality` runs the full Quality workflow (reused through `workflow_call`).
2. `plan` runs `next-version.mjs`. If `next` is empty, the run ends with no release.
3. `publish` builds and pushes a multi-platform image (`linux/amd64`, `linux/arm64`) with provenance (`mode=max`) and an SBOM, then:
   - records the release in `docs/releases.json` and regenerates `README.md`, `CHANGELOG.md` and `docs/DOCKERHUB.md`;
   - commits them as `chore(release): vX.Y.Z [skip ci]` as the github-actions bot and pushes to `main`;
   - pushes the tag `vX.Y.Z` and creates a GitHub Release with generated notes;
   - updates the Docker Hub description. If that step fails (for example the token scope is too narrow) it only warns and the release stays successful.

## Image tags

`X.Y.Z`, `X.Y`, `X`, `latest` and `sha-<short commit>` on `docker.io/kalyanreddy1009/k8scnvs` (override with the `DOCKERHUB_IMAGE` variable).

## How the README sections update

`README.md` contains marker pairs `<!-- NAME:START -->` and `<!-- NAME:END -->` for `RELEASE-BANNER`, `WHATS-NEW`, `RELEASE-HISTORY`, `DOCKER-IMAGE` and `IMAGE-VERSIONS`. The renderer replaces only the text between them from `docs/releases.json`, and fails if a marker is missing. The version table shows the latest release plus the previous 8.

- Regenerate: `npm run release:render -- --write`
- Verify nothing is stale: `npm run release:render -- --check`
- Use `--readme <path>` to render a different README (tests use `scripts/release/fixtures/README.fixture.md`).

Do not edit generated blocks, `CHANGELOG.md`, `docs/DOCKERHUB.md` or `docs/releases.json` by hand.

## Required secrets and variables

- Secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` (the token needs read, write and delete scope for the description update; write is enough to push images).
- Variable (optional): `DOCKERHUB_IMAGE`.
- The repository must allow the workflow's `GITHUB_TOKEN` to push to `main` (branch protection must permit the github-actions bot, or the release commit step fails).

## Manual dispatch

Actions, Release, Run workflow, branch `main`. It performs the same plan and publish steps; with no releasable commits it ends without publishing.

## Recovering from a failed publish

- Failed before the image push: fix the cause and re-run the workflow. Nothing was published.
- Image pushed but docs commit, tag or GitHub Release failed: the tag does not exist yet, so the next run would compute the same version and try to push the same tags. Re-run the failed workflow run; image tags are overwritten with an identical build input. If the docs commit landed but the tag did not, create the tag on that commit (`git tag vX.Y.Z <commit>` then `git push origin vX.Y.Z`) and run `gh release create vX.Y.Z --generate-notes --verify-tag`.
- Docker Hub description failed: only a warning. Fix the token scope and re-run, or paste `docs/DOCKERHUB.md` into the Docker Hub page.
- Never reuse or move a published version tag. Ship a new fix instead.
