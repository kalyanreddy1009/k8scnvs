# M8 — Completeness, release automation, and hero documentation

M8 is the release milestone. It turns the accepted M1–M7 application into a publicly documented, automatically released project:

- a **completeness audit** of every requirement, with gaps closed or explicitly decided;
- **release automation**: Conventional Commits decide the next semantic version; every qualifying merge to `main` publishes a versioned public image to Docker Hub (`docker.io/kalyanreddy1009/k8scnvs`), a git tag, a GitHub Release, and regenerated release sections in the README;
- a **hero README** that works as the project's landing page, with animated SVG artwork and real animated recordings of the app;
- **architecture and design diagrams**, a **tutorial**, and a **user guide**;
- a **docs checker** that keeps links, images, diagrams, and script names honest.

Repository: <https://github.com/kalyanreddy1009/k8scnvs>. Docker Hub: <https://hub.docker.com/r/kalyanreddy1009/k8scnvs>. Nothing in this milestone may expose Secret values, kubeconfigs, tokens, or provider keys, including in images.

## Shared contract (every M8 task follows this)

### File layout

| Path | Owner task | Contents |
| --- | --- | --- |
| `docs/assets/*.svg` | M8.3 brand art | Hand-authored animated SVGs (hero, architecture flow, how-it-works, feature cards, dividers). |
| `docs/assets/version-dark.svg`, `docs/assets/version-light.svg` | M8.2 release tooling | Generated version banner. |
| `docs/media/*.png` | M8.4 demo capture | Animated PNG (APNG) recordings of the real production app. |
| `docs/images/*.png` | M8.4 demo capture | Static screenshots, `-dark` and `-light` variants. |
| `docs/releases.json` | M8.2 | Release data, the single source for every generated release section. |
| `CHANGELOG.md`, `docs/DOCKERHUB.md` | M8.2 | Generated. |
| `scripts/release/` | M8.2 | `next-version.mjs`, `render-release-docs.mjs`, shared modules, `*.test.mjs`. |
| `scripts/media/` | M8.4 | `apng.mjs` (encoder), `capture-demo.mjs`, `*.test.mjs`. |
| `scripts/check-docs.mjs` | M8.6 | Docs checker. |
| `.github/workflows/release.yml` | M8.2 | Release workflow (plus a `workflow_call` trigger on `quality.yml`). |

### Generated README sections

The release renderer owns the text between these marker pairs and nothing else in `README.md`:

| Marker pair | Contents |
| --- | --- |
| `<!-- RELEASE-BANNER:START -->` … `<!-- RELEASE-BANNER:END -->` | `<picture>` with `docs/assets/version-{dark,light}.svg`. |
| `<!-- WHATS-NEW:START -->` … `<!-- WHATS-NEW:END -->` | "What's new in vX.Y.Z", grouped. |
| `<!-- RELEASE-HISTORY:START -->` … `<!-- RELEASE-HISTORY:END -->` | Latest 9 versions, one line each, plus a link to `CHANGELOG.md`. |
| `<!-- DOCKER-IMAGE:START -->` … `<!-- DOCKER-IMAGE:END -->` | Current image facts: version, tags, digest, platforms, size, pull and run commands. |
| `<!-- IMAGE-VERSIONS:START -->` … `<!-- IMAGE-VERSIONS:END -->` | Table of the current `latest` plus the previous 8 releases. |

### Versioning rule

Conventional Commits since the last `v*` tag: a `BREAKING CHANGE:` footer or `type!:` gives a **major** release; any `feat` gives **minor**; any `fix` or `perf` gives **patch**; only `docs`, `test`, `ci`, `chore`, `refactor`, `style`, or `build` gives **no release**. The first release is **v1.0.0**. Release commits (`chore(release): …`) are ignored.

### Visual language for README art

README art follows `docs/DESIGN_SYSTEM.md` colours exactly (dark: canvas `#08090a`, surface `#111318`, raised `#191c22`, text `#f4f5f7`/`#9aa2af`, accent `#7c83db`; light: canvas `#f3f2ef`, surface `#ffffff`, text `#181b20`/`#4f5967`, accent `#4f56b8`; category colours workload/network/storage/config/rbac as listed there). Marketing art may animate, unlike the product UI, under these rules:

- Motion explains a mechanism (data moving through a pipeline, a graph assembling, a watch event arriving). No decorative glow, confetti, or constant pulsing.
- Durations 150–600 ms per step; easing `cubic-bezier(0.2, 0, 0, 1)` (decelerate) for entrances; loops hold their final state 2–4 s before restarting; no slow full-surface oscillation.
- Only `transform`, `opacity`, `stroke-dashoffset` animate.
- Every animated SVG contains `@media (prefers-reduced-motion: reduce)` that shows a complete static frame.
- System font stacks only (`-apple-system, "Segoe UI", system-ui, sans-serif`; mono `ui-monospace, "Cascadia Code", Consolas, monospace`), negative tracking on large display text. No external URLs inside SVGs.
- Packets or flows in diagrams are labelled illustrations of the pipeline, never claims of live traffic.

## Tasks

| Task | Deliverables | Acceptance |
| --- | --- | --- |
| M8.1 Completeness audit | `docs/COMPLETENESS.md`: every requirement from `prompt.md`, `enhance_prompt.md`, and roadmap phases 0–8 / milestones M1–M7 with status and evidence. Gaps within approved scope closed with tests; the rest listed under "Requires user decision". | Every row cites evidence; no functionality removed. |
| M8.2 Release automation | `release.yml`, `scripts/release/*`, `docs/releases.json`, `CHANGELOG.md`, `docs/DOCKERHUB.md`, `docs/RELEASING.md`, `CONTRIBUTING.md`, version banner. | Unit tests for every version rule and renderer; `node scripts/check-workflow.mjs`; local dry run against real history. |
| M8.3 Brand art | Animated hero, architecture flow, how-it-works, feature cards, dividers (dark and light). | Valid SVG, reduced-motion frame, no external refs, under 60 KB each. |
| M8.4 Demo capture | APNG encoder with tests; capture script; recordings and static screenshots from the real production build using bundled fixtures. | Each APNG under 5 MB and valid; no secrets visible. |
| M8.5 Diagrams and guides | Mermaid diagrams in `docs/ARCHITECTURE.md`; new `docs/DESIGN.md`, `docs/TUTORIAL.md`, `docs/USER_GUIDE.md`. | Every component cites code; every UI label matches the app. |
| M8.6 Docs checker | `scripts/check-docs.mjs` (`npm run check:docs`). | Passes on the final docs; unit tests. |
| M8.7 Hero README | Landing-page `README.md` with all generated sections. | `npm run check:docs`. |
| M8.8 Final acceptance | Full gate matrix, review, merge with M7, push to `main`. | All gates green; release pending until the first workflow run. |

First real GitHub Actions run, Docker Hub publication, and the Docker Hub description update stay **NOT VERIFIED** until they run on GitHub.

## Licence (decided 2026-12-09): AGPL-3.0-only plus a commercial licence

The product is **k8scnvs**. The repo, the image and the product brand are all `k8scnvs`. The owner holds the copyright and offers two licences.

- `LICENSE` contains the exact AGPL-3.0 text. The SPDX identifier is `AGPL-3.0-only`.
- `COMMERCIAL-LICENSE.md` explains in plain language who needs a commercial licence and how to request one: companies that change k8scnvs, ship it inside their own product, or offer it as a hosted service, and do not want to publish their source code under the AGPL. Commercial contact goes through GitHub (an issue template or the owner's GitHub profile). Never use the owner's private email unless the owner provides one for this.
- `NOTICE` names k8scnvs (KubeCanvas), says "Copyright 2026 kalyanreddy1009", and says it is dual-licensed under AGPL-3.0-only or a commercial licence.
- `"license": "AGPL-3.0-only"` in package.json.
- Each source file carries an SPDX header: `SPDX-License-Identifier: AGPL-3.0-only` (TS, MJS and Go). Generated and vendored files are exempt.
- `CONTRIBUTING.md` requires agreeing to a contributor licence agreement (`CLA.md`, which grants the owner the right to relicense contributions commercially). The pull request template includes a CLA checkbox. Contributors must also sign off (DCO) with `Signed-off-by`.
- Container image labels: `org.opencontainers.image.licenses=AGPL-3.0-only`, plus the source URL. AGPL section 13: the running app's About and Help surface links to the source repo, because users who reach it over a network must be offered the source.
- Third-party notices (npm and Go) go inside the image and in `docs/THIRD_PARTY_NOTICES.md`. Check that every dependency licence is compatible with AGPL-3.0 and flag any that is not.
- README: a licence badge, a "License and commercial use" section, and a link to COMMERCIAL-LICENSE.md.
- `check-docs` fails if any of LICENSE, NOTICE, COMMERCIAL-LICENSE.md, CLA.md or the package.json licence field is missing or inconsistent, or if a source file has no SPDX header.

## Rename: KubeCanvas → k8scnvs (decided 2026-12-09)

The product's display name everywhere is **k8scnvs**, all lower case, even at the start of a sentence. A display name with a capital letter is not used.

- Rename every user-facing string: UI text such as the title bar, header, About, onboarding and the learning lab; page `<title>`; manifest and package names; helper CLI names and help output; log prefixes users can see; container labels; and all docs, diagrams, SVG art and the README.
- Rename the code identifiers that carry the name (for example `kubecanvas` in package names, the localStorage or IndexedDB keys, file names, env vars, Go module paths) only where it is safe to do so. Persisted keys (IndexedDB, localStorage, project file format) need a migration that reads the old `kubecanvas*` keys once, so existing users keep their projects. Add tests for the migration.
- Env vars: accept the new `K8SCNVS_*` name, and keep reading the old `KUBECANVAS_*` name as a deprecated fallback with a warning for one release.
- Keep the old name only in CHANGELOG history and in migration code and tests.
- `check-docs` fails if "KubeCanvas" appears outside an allow-list (CHANGELOG and migration code and tests).
- Commit the rename on its own as `refactor: rename product to k8scnvs`, before the docs and art commits, so later work uses the new name.
