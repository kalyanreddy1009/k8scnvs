# Contributing to k8scnvs

Thanks for helping. Please open an issue before large changes.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <description>`. The type decides the released version, so choose it honestly.

- `feat` releases a minor version; `fix` and `perf` release a patch.
- Add `!` after the type or a `BREAKING CHANGE:` footer for a major release.
- `docs`, `test`, `ci`, `chore`, `refactor`, `style` and `build` do not release.

Sign off every commit (`git commit -s`) to certify the Developer Certificate of Origin. See [docs/RELEASING.md](docs/RELEASING.md) for the release flow.

## Before opening a pull request

Run `npm test`, `npm run typecheck`, `npm run lint` and `node scripts/check-workflow.mjs`. Add tests for behaviour you change.

## Contributor licence agreement

See CLA.md.
