<!-- SPDX-License-Identifier: AGPL-3.0-only -->

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" width="100%" alt="k8scnvs: YAML on the left types itself in while a Deployment, ReplicaSet, two Pods, a Service and a ConfigMap appear on a canvas, connected by owner, selector and reference edges, ending with a 'Validated: 0 issues' badge.">
</picture>

<h3>See your Kubernetes manifests as a living architecture.</h3>

<p>
k8scnvs turns plain Kubernetes YAML into an interactive, validated architecture diagram, entirely in your browser.<br>
Edit, explain, simulate, render Helm and Kustomize, and compare against a live cluster when you choose to.
</p>

<p>
<a href="LICENSE"><img alt="License: AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-7c83db"></a>
<a href="COMMERCIAL-LICENSE.md"><img alt="Commercial licence available" src="https://img.shields.io/badge/commercial%20licence-available-4f56b8"></a>
<a href="https://github.com/kalyanreddy1009/k8scnvs/actions/workflows/release.yml"><img alt="Release workflow" src="https://github.com/kalyanreddy1009/k8scnvs/actions/workflows/release.yml/badge.svg"></a>
<img alt="Kubernetes v1.34 schemas" src="https://img.shields.io/badge/kubernetes-v1.34%20schemas-326ce5?logo=kubernetes&logoColor=white">
</p>

<!-- RELEASE-BANNER:START -->
**Latest release: v1.0.0** (2026-12-10)

[![Docker image version](https://img.shields.io/docker/v/kalyanreddy1009/k8scnvs?sort=semver&label=image)](https://hub.docker.com/r/kalyanreddy1009/k8scnvs) [![Docker image size](https://img.shields.io/docker/image-size/kalyanreddy1009/k8scnvs/latest)](https://hub.docker.com/r/kalyanreddy1009/k8scnvs) [![Docker pulls](https://img.shields.io/docker/pulls/kalyanreddy1009/k8scnvs)](https://hub.docker.com/r/kalyanreddy1009/k8scnvs)
<!-- RELEASE-BANNER:END -->

<p>
<a href="#-quick-start"><b>Quick start</b></a> ·
<a href="#-see-it-in-action"><b>Demo</b></a> ·
<a href="#-features"><b>Features</b></a> ·
<a href="#-how-it-works"><b>How it works</b></a> ·
<a href="docs/TUTORIAL.md"><b>Tutorial</b></a> ·
<a href="docs/USER_GUIDE.md"><b>User guide</b></a> ·
<a href="#-docker-image"><b>Docker image</b></a> ·
<a href="#-license-and-commercial-use"><b>License</b></a>
</p>

<br>

<img src="docs/media/demo-overview.png" width="100%" alt="Recording of the real app: importing manifests, the graph laying itself out, inspecting a resource, validating an edit and switching theme.">

<sub>A real recording of k8scnvs, not a mock-up. Every frame comes from the app running the repository's test manifests.</sub>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/divider-dark.svg">
  <img src="docs/assets/divider-light.svg" width="100%" alt="">
</picture>

## ✦ Why k8scnvs

<table>
<tr>
<td width="33%" valign="top">

### 🔒 Local-first, private by default
Your manifests never leave the browser. No account, no backend, no telemetry. Kubernetes `Secret` values are redacted from diagrams and reports, and never stored unless you opt in.

</td>
<td width="33%" valign="top">

### 🧭 Honest about what it knows
Every element is **declared** (in your YAML), **expected** (what controllers would create), or **observed** (read from a cluster you chose). Nothing is invented: no fake traffic, health or status.

</td>
<td width="33%" valign="top">

### 🎓 Built to teach
27 lessons from beginner to advanced, six simulation families and plain-language explanations turn the diagram into a Kubernetes classroom.

</td>
</tr>
</table>

## ⚡ Quick start

**Run the published image.** No install is needed, and the app is served only on your own machine:

```sh
docker run --rm -p 127.0.0.1:8080:8080 docker.io/kalyanreddy1009/k8scnvs:latest
```

Then open <http://127.0.0.1:8080>.

> [!IMPORTANT]
> Always publish the port as `127.0.0.1:8080:8080`. Never expose k8scnvs on a shared or untrusted network: anyone who can reach the port can pair with its optional helpers. See [Container security](docs/CONTAINER.md).

The image above runs the browser app only. To add **Helm and Kustomize rendering** and the **read-only cluster explorer**, enable the optional helpers:

```sh
docker run --rm -p 127.0.0.1:8080:8080 \
  -e K8SCNVS_ENABLE_M5_HELPER=1 \
  -e K8SCNVS_ENABLE_CLUSTER_HELPER=1 \
  docker.io/kalyanreddy1009/k8scnvs:latest
```

<details>
<summary><b>Run from source</b> (Node.js 26, npm 11)</summary>

```sh
git clone https://github.com/kalyanreddy1009/k8scnvs.git
cd k8scnvs
npm ci
npm run dev            # browser app only
npm run helper:dev     # + Helm/Kustomize helper (needs the Go toolchain in docs/DEPENDENCIES.md)
npm run cluster:dev    # + read-only cluster, telemetry and AI helper
```

Production build: `npm run build && npm run preview -- --host 127.0.0.1 --port 4173`.

</details>

New here? The **[tutorial](docs/TUTORIAL.md)** walks you from your first import to a live cluster in 11 short lessons.

## 🎬 See it in action

<table>
<tr>
<td width="50%" valign="top">
<b>Import a folder</b><br>
<img src="docs/media/demo-import.png" width="100%" alt="Recording: importing a folder of manifests and watching the graph appear.">
</td>
<td width="50%" valign="top">
<b>Break, fix and validate</b><br>
<img src="docs/media/demo-edit-validate.png" width="100%" alt="Recording: a Service selector mismatch shows a warning, the YAML is fixed in the editor, and diagnostics turn clean.">
</td>
</tr>
<tr>
<td valign="top">
<b>Seven views over one graph</b><br>
<img src="docs/media/demo-views.png" width="100%" alt="Recording: switching between application, network, workload and namespace views.">
</td>
<td valign="top">
<b>Render a Helm chart</b><br>
<img src="docs/media/demo-helm.png" width="100%" alt="Recording: rendering a local Helm chart through the helper and viewing the result.">
</td>
</tr>
<tr>
<td valign="top">
<b>Learn by doing</b><br>
<img src="docs/media/demo-learning.png" width="100%" alt="Recording: a Learning Lab lesson with a live graph and a knowledge check.">
</td>
<td valign="top">
<b>Dark and light, both first-class</b><br>
<img src="docs/media/demo-theme.png" width="100%" alt="Recording: toggling between the dark and light themes.">
</td>
</tr>
</table>

## 🧩 How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/how-it-works-dark.svg">
  <img src="docs/assets/how-it-works-light.svg" width="100%" alt="Four steps lighting up in sequence: Import (YAML, folder, ZIP, Helm), Analyze (relationships and diagnostics), Visualize (canvas and views), Act (fix, export, learn, connect a cluster).">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-import-dark.svg">
  <img src="docs/assets/flow-import-light.svg" width="100%" alt="Import pipeline: Import, Parse, Secret classification, Analyze in a web worker, Layout worker, Canvas. A newer edit cancels the running analysis so stale results never win.">
</picture>

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-import-dark.svg"><img src="docs/assets/feature-import-light.svg" width="100%" alt="Animated card: files, folders and ZIP archives become graph nodes."></picture>

**Import anything local.** Multi-file, multi-document YAML, whole folders and streamed ZIP archives, with strict size, depth and compression-ratio limits. A failed import never replaces your current graph.
</td>
<td width="50%" valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-validate-dark.svg"><img src="docs/assets/feature-validate-light.svg" width="100%" alt="Animated card: a broken selector edge turns red, the YAML is fixed, and it turns green."></picture>

**Validate as you type.** 27 pinned Kubernetes v1.34 schemas, located diagnostics, completion and formatting in a full Monaco editor. Broken selectors and missing references are flagged with the exact field.
</td>
</tr>
<tr>
<td valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-views-dark.svg"><img src="docs/assets/feature-views-light.svg" width="100%" alt="Animated card: one graph switching between application, network, workload and security views."></picture>

**Seven views, one graph.** Application, Network, Workload, Cluster, Storage, Security and Namespace, with stable positions, filters, highlighting, a minimap and keyboard inspection.
</td>
<td valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-helm-dark.svg"><img src="docs/assets/feature-helm-light.svg" width="100%" alt="Animated card: a Helm chart and values render into manifests and a diff."></picture>

**Helm and Kustomize, rendered for real.** Official SDKs render local charts and overlays in an isolated, network-disabled helper, with snapshots and visual diffs.
</td>
</tr>
<tr>
<td valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-cluster-dark.svg"><img src="docs/assets/feature-cluster-light.svg" width="100%" alt="Animated card: observed resources arrive from a cluster and drift states appear."></picture>

**Compare with a live cluster (read-only).** Snapshot and watch a cluster you select. Six drift states (`matching`, `modified`, `desired-only`, `observed-only`, `stale`, `unknown`), with no writes and no Secret reads, ever.
</td>
<td valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-learn-dark.svg"><img src="docs/assets/feature-learn-light.svg" width="100%" alt="Animated card: a lesson step with a live graph and a check mark."></picture>

**Learning Lab and Simulation Lab.** 27 lessons with live graphs and validated challenges, plus scaling, Pod-failure, scheduling, networking, storage and configuration simulations, all clearly labelled *Simulated*.
</td>
</tr>
<tr>
<td valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-export-dark.svg"><img src="docs/assets/feature-export-light.svg" width="100%" alt="Animated card: the diagram exports to SVG, PNG, PDF and reports."></picture>

**Export what you see.** SVG, PNG, PDF, YAML, inventory and relationship reports. Reports use redacted, allowlisted data, so Secrets stay out.
</td>
<td valign="top">
<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-ai-dark.svg"><img src="docs/assets/feature-ai-light.svg" width="100%" alt="Animated card: a consent dialog, redaction, and an answer labelled not verified."></picture>

**Optional AI explanations, on your terms.** Local Ollama or opt-in OpenAI. You see the exact sanitized context and consent every time; answers are labelled **NOT VERIFIED** and have no tools.
</td>
</tr>
</table>

<details>
<summary><b>Full feature reference</b></summary>

- **Parsing and identity.** Multi-file, multi-document YAML with per-file limits, located diagnostics, accessible editor tabs and cross-file selector relationships. Resource identity is API group + kind + namespace + name, and duplicates name both declarations.
- **Projects.** Versioned local projects and variants: create, rename, import, reopen, delete, autosave, saved layouts, revision conflicts and migration backups, with explicit quota, unavailable and blocked states.
- **Secret safety.** Default-deny Secret persistence with direct, List and annotation detection (including escaped and line-continued kinds), clear *Not saved* states, explicit opt-in and revocation. No encryption is claimed.
- **Schemas.** 27 lazy, pinned v1.34.12 schemas, precompiled at build time. CRDs, Gateway resources, Knative and other custom resources report `schema unavailable` and stay editable.
- **Expected workloads.** Registry-driven expansion for Deployments, ReplicaSets, StatefulSets, DaemonSets and Jobs, with stable ordinals, per-ordinal claims and global caps (100 expected Pods per Deployment, 500 expected nodes overall). CronJobs and DaemonSets never get invented replica counts.
- **Relationships.** Declared references, selector evidence, ReferenceGrants, storage, RBAC, scaling and scheduling edges, all taken from actual fields. Missing targets say `not found in this project`, and names alone never create an edge.
- **Workers.** Cancellable analysis, schema and ELK layout workers. Invalid YAML keeps the last valid graph.
- **Inspector.** Applicable tabs with redacted configuration, annotations, source relationships and plain-language explanations.
- **Helm and Kustomize.** Helpers, ordered values overrides, vendored dependencies, capability controls, bases and overlays, patches, generators and image transforms. Remote dependencies are never downloaded, and plugins and post-renderers are disabled.
- **Cluster.** Kubeconfig and context selection, or an in-memory short-lived ServiceAccount token. Paginated snapshots and typed watches with bookmarks, reconnect and resume, HTTP 410 expiry and chunked relists. Opt-in GKE/EKS exec requires exact per-context command confirmation.
- **Telemetry.** Real PromQL against Prometheus, or OTLP series through an OpenTelemetry Collector's Prometheus exporter. No-series, empty and partial states never become "healthy zero traffic".

</details>

## 🏗️ Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-flow-dark.svg">
  <img src="docs/assets/architecture-flow-light.svg" width="100%" alt="Architecture: the browser app (canvas, web workers, IndexedDB) talks over /v1/render and /v1/cluster to optional helpers bound to 127.0.0.1 behind a session token; the cluster helper reaches the Kubernetes API, Prometheus, Ollama and OpenAI.">
</picture>

The core app is a static React + TypeScript bundle: parsing, analysis and layout all run in your browser, in web workers. Two **optional Go helpers** run on `127.0.0.1` only, behind a per-start session token, an exact Host/Origin check and a strict request allowlist. One renders Helm and Kustomize; the other reads a cluster, telemetry and AI. In the Docker image a small Node server serves the app and proxies an exact route allowlist to those loopback helpers.

<details>
<summary><b>Helm and Kustomize rendering flow</b></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-helm-dark.svg">
  <img src="docs/assets/flow-helm-light.svg" width="100%" alt="Helm flow: the browser pairs with the render helper, posts /v1/render/helm with the X-K8scnvs-Session header, the helper renders in an isolated worker with no network, and manifests return to the canvas.">
</picture>

</details>

<details>
<summary><b>Read-only cluster flow</b></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-cluster-dark.svg">
  <img src="docs/assets/flow-cluster-light.svg" width="100%" alt="Cluster flow: kubeconfig held in memory, auth validated, cloud exec only after exact confirmation, read-only get, list and watch, snapshot returned without Secrets, watch updates pulsing.">
</picture>

</details>

<details>
<summary><b>AI explanation flow</b></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-ai-dark.svg">
  <img src="docs/assets/flow-ai-light.svg" width="100%" alt="AI flow: the context is sanitized, a consent dialog shows exactly what will be sent, the helper re-validates, Ollama or OpenAI answers, and the answer is labelled not verified.">
</picture>

</details>

Diagrams you can edit as text (Mermaid): **[Architecture](docs/ARCHITECTURE.md)** · **[Design](docs/DESIGN.md)**.

## 🛡️ Security and privacy

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/trust-boundaries-dark.svg">
  <img src="docs/assets/trust-boundaries-light.svg" width="100%" alt="Trust boundaries: the browser origin, loopback helpers and external systems as nested zones, with controls on each edge: Content-Security-Policy, Host/Origin checks, session token, Secret classifier, loopback-only binding, read-only cluster access, and AI consent and redaction.">
</picture>

- **Nothing leaves your machine** unless you connect a cluster or explicitly consent to an AI request.
- **Secrets** are redacted at the graph boundary, blocked from persistence by default, and never read from clusters.
- **Helpers** bind only to `127.0.0.1`, require a 256-bit per-start session token, and reject unexpected hosts, origins, methods, headers and fields.
- **Browser hardening:** a strict Content-Security-Policy (no `unsafe-eval`), `frame-ancestors 'none'`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.
- **Container:** non-root, digest-pinned base images, no baked credentials.

Read the full model in **[Security review](docs/SECURITY_REVIEW.md)** and **[Cluster credentials](docs/CLUSTER_CREDENTIALS.md)**. Please report vulnerabilities privately through GitHub's *Report a vulnerability* button on this repository.

## 🐳 Docker image

<!-- DOCKER-IMAGE:START -->
Current version: **v1.0.0**

```sh
docker pull docker.io/kalyanreddy1009/k8scnvs:latest
docker pull docker.io/kalyanreddy1009/k8scnvs:1.0.0
docker run --rm -p 127.0.0.1:8080:8080 docker.io/kalyanreddy1009/k8scnvs:1.0.0
```

- Digest: `sha256:46d020b45ea440e52af2746da1deca53c550f899e82be0de06374e6437daf7e2`
- Platforms: linux/amd64, linux/arm64
- Tags: `1.0.0`, `1.0`, `1`, `latest`

Publish the port only to `127.0.0.1`. See [docs/CONTAINER.md](docs/CONTAINER.md) for details.
<!-- DOCKER-IMAGE:END -->

## 🆕 What's new

<!-- WHATS-NEW:START -->
### What's new in v1.0.0

#### Features

- add AGPL and commercial licensing with About dialog
- add manual service account token login
- add non-root app helper container
- confirm cloud plugins per cluster context
- add confirmed cloud credential plugins
- add consented grounded AI assistant
- add grounded AI provider adapters
- add sanitized grounded AI client
- add real telemetry and observed traffic
- add real telemetry providers
- add bounded typed telemetry client
- add live observed drift to Cluster Explorer
- add typed bounded cluster watch client
- add resumable read-only cluster watches
- add observed Cluster Explorer
- add read-only cluster helper and envtest coverage
- map observed resources and relationships
- add typed cluster browser client
- add isolated cluster development launcher
- add isolated official rendering helper
- add lazy Helm and Kustomize explorer
- add typed rendering client and graph comparison
- ingest bounded Helm and Kustomize sources
- commit rendered variants atomically
- add isolated M5 helper tooling
- export sanitized learning progress
- add learning and simulation lab workspaces
- complete all nine advanced lessons
- add ten real intermediate lessons
- add eight real beginner lessons
- show real configuration change summaries
- add pure Kubernetes learning simulations
- summarize real configuration graph diffs
- add secret-safe learning progress records
- add safe diagram and project exports
- add applicable inspector configuration tabs
- add seven views of the resource graph
- resolve resource references and workload expansion
- add kind registry and expanded schemas
- add offline Kubernetes schema editing
- add bounded folder and ZIP ingestion
- add safe versioned project persistence
- add multi-file workspace analysis and tabs

#### Fixes

- accept Windows short path names for approved cloud plugins
- ignore line endings when checking generated release docs
- recover from schema load failures and finish legacy data cleanup
- harden release workflow against partial and off-main publishes
- precompile schema validators and drop unsafe-eval from CSP
- remove placeholder rail items and refresh release status docs
- close M8 security audit findings
- bind cloud exec consent to server and binary
- cap aggregate watch resource count
- reject duplicate observed resource identities
- bound and deduplicate cluster discovery
- cap rendered document count
- preflight case-variant kustomization files
- bound StatefulSet claim expansion before allocation
- classify escaped Secret kinds before persistence
- restore explicit automatic graph layout
- preserve declared labels in AI context
- harden AI payload and cancellation boundaries
- harden watch and snapshot lifecycle bounds
- include empty telemetry in AI contexts
- canonicalize cluster-scoped observed IDs
- align observed core resource identity
- reject aliases and merge keys in rendered YAML
- resolve aliases before Secret redaction
- redact merged and Unicode Secret fields
- redact case-varied Secret and List fields
- canonicalize Kustomize preflight and bound expansion
- scrub render worker environment
- isolate SDK renders in bounded workers
- close review redaction and deadline gaps
- patch Monaco DOMPurify transitive dependency
- complete live rendering interoperability
- allow exact browser preflight
- retain render summary on architecture open
- bound helper responses and deadlines
- isolate rendered models and preserve diffs
- consume Monaco worker error events
- handle worker error events
- count selectors across PodGroup thresholds
- harden simulation provenance and stale guards
- keep dense graph labels and edges accessible
- summarize every configuration field change
- preserve graph state across filtered views
- complete M2 security review and acceptance
- close M2 persistence and ZIP security findings
- warn before leaving unsaved changes
- meet theme contrast and text size requirements
- add accessible names and mobile explorer drawer
- support keyboard inspection and aria tabs
- preserve graph layout and clarify relationships
- cap and group expected graph nodes
- clear previous project graphs on import
- isolate analysis failures by document
- validate service target ports
- key resource scope by api group and kind
- support YAML merges and interoperability warnings
- support list items and generated identities
- explain selectorless and zero-replica services
- validate workload selectors and expressions
- reject non-string labels and selectors
- redact embedded secrets and expand list items

#### Performance

- prefilter Secret classification before full YAML parse
- bound large graph commit tasks
- keep production graph tasks below 100 ms
- lazy-load Monaco and YAML editor assets
- move analysis and layout into workers
<!-- WHATS-NEW:END -->

## 📚 Documentation

| Start here | Reference | Under the hood |
| --- | --- | --- |
| [Tutorial](docs/TUTORIAL.md) | [User guide](docs/USER_GUIDE.md) | [Architecture](docs/ARCHITECTURE.md) |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | [Supported resources](docs/SUPPORTED_RESOURCES.md) | [Design](docs/DESIGN.md) · [Design system](docs/DESIGN_SYSTEM.md) |
| [Container](docs/CONTAINER.md) | [Core API](docs/API.md) | [Security review](docs/SECURITY_REVIEW.md) |
| [Deployment](docs/DEPLOYMENT.md) | [Cluster credentials](docs/CLUSTER_CREDENTIALS.md) | [Completeness audit](docs/COMPLETENESS.md) |
| [kind walkthrough](docs/KIND.md) | [Third-party notices](docs/THIRD_PARTY_NOTICES.md) | [Functionality inventory](docs/FUNCTIONALITY.md) |
| [Releasing](docs/RELEASING.md) | [Changelog](CHANGELOG.md) | [Roadmap](docs/ROADMAP.md) |

## ⚙️ Configuration

All settings are environment variables read when a helper starts. None are needed for the browser app.

| Variable | Purpose |
| --- | --- |
| `K8SCNVS_ENABLE_M5_HELPER` | `1` enables the Helm/Kustomize helper in the container |
| `K8SCNVS_ENABLE_CLUSTER_HELPER` | `1` enables the read-only cluster, telemetry and AI helper in the container |
| `K8SCNVS_PROMETHEUS_URL` | Loopback Prometheus origin with an explicit port, e.g. `http://127.0.0.1:9090` |
| `K8SCNVS_OTEL_URL` | Loopback OpenTelemetry Collector Prometheus-exporter origin |
| `K8SCNVS_AI_PROVIDER` | `ollama` or `openai`; omit to disable AI |
| `K8SCNVS_AI_MODEL` | Model name, e.g. `llama3.2` |
| `K8SCNVS_AI_API_KEY` | OpenAI only. Read from the environment, never stored or shown |

AI destinations are fixed: OpenAI is `https://api.openai.com:443`, and Ollama is `http://127.0.0.1:11434`.

## 🧪 Development

```sh
npm run dev          # development server
npm run build        # typecheck and production build
npm test             # unit tests (Vitest)
npm run test:e2e     # browser workflows and axe accessibility checks (Playwright)
npm run typecheck    # strict TypeScript
npm run lint         # ESLint
npm run test:go      # Go helper tests
npm run test:bundle  # initial-bundle budget
```

Every pull request runs the full [quality workflow](.github/workflows/quality.yml): unit, type, lint, bundle, audit, Go, five Playwright suites, a kind cluster and a container smoke test.

## 🚀 Releases and versioning

Every merge to `main` is released automatically. The version comes from the [Conventional Commits](https://www.conventionalcommits.org/) since the last release:

| Commits since the last release | New version |
| --- | --- |
| `feat!:` or a `BREAKING CHANGE:` footer | **major** (`2.0.0`) |
| `feat:` | **minor** (`1.1.0`) |
| `fix:` or `perf:` | **patch** (`1.0.1`) |
| only `docs`, `test`, `ci`, `chore`, `refactor`, `style`, `build` | no release |

Each release publishes a multi-architecture image (amd64 and arm64) with provenance and an SBOM to Docker Hub as `X.Y.Z`, `X.Y`, `X` and `latest`. It also refreshes the sections of this README marked as generated, the [changelog](CHANGELOG.md) and the Docker Hub description. See [Releasing](docs/RELEASING.md).

<!-- RELEASE-HISTORY:START -->
- **v1.0.0** (2026-12-10): 109 highlights, 191 commits

Full history: [CHANGELOG.md](CHANGELOG.md).
<!-- RELEASE-HISTORY:END -->

## ⚠️ Known limitations

- **Not verified against real clouds or live AI.** Real GKE/EKS authentication and live OpenAI/Ollama calls have fixture coverage only and are labelled **NOT VERIFIED** in the app. The container ships no cloud CLIs.
- **Helpers need one trusted OS principal per network namespace.** Optional helpers must not run on shared multi-user hosts. Loopback binding and fetch metadata do not authenticate another local account.
- **Remote content is never fetched.** Remote Helm dependencies and Kustomize bases fail explicitly, by design.
- **Custom resources** stay editable and graphable but report `schema unavailable`.
- **Performance figures are machine-specific.** On the reference laptop the 500-Pod import and layout stays at or under about 80 ms per task on a quiet machine. See [M7 performance](docs/M7_PERFORMANCE.md) for every run, misses included.
- **Exports.** PDF is a single-page raster, and diagram export captures the saved layout, not transient highlights.
- **Offline.** It works offline once assets are cached; there is no service-worker install.

## 🤝 Contributing

Contributions are welcome. Please read **[CONTRIBUTING.md](CONTRIBUTING.md)**. Every pull request must agree to the **[Contributor Licence Agreement](CLA.md)** (a checkbox in the PR template) and sign off commits (`git commit -s`). The CLA keeps the project able to offer a commercial licence alongside AGPL.

## 📜 License and commercial use

k8scnvs is **dual-licensed**:

- **Open source:** [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`). It is free to use, study, modify and share. If you run a modified version as a network service, you must offer its source to its users.
- **Commercial:** for companies that want to embed k8scnvs in a closed product, offer it as a hosted service, or keep modifications private. See **[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)**.

Copyright © 2026 [kalyanreddy1009](https://github.com/kalyanreddy1009). See [NOTICE](NOTICE) and [third-party notices](docs/THIRD_PARTY_NOTICES.md).

## 🏷️ Image versions

The latest published image and the eight before it. This table updates automatically on every release.

<!-- IMAGE-VERSIONS:START -->
| Version | Date | Digest | Pull command | Highlights |
| --- | --- | --- | --- | --- |
| **v1.0.0** (latest) | 2026-12-10 | `sha256:46d020b45ea4` | `docker pull docker.io/kalyanreddy1009/k8scnvs:1.0.0` | 43 features · 61 fixes · 5 performance |
<!-- IMAGE-VERSIONS:END -->

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/divider-dark.svg">
  <img src="docs/assets/divider-light.svg" width="100%" alt="">
</picture>

<sub>Built with care for everyone who has ever stared at a wall of YAML. ⎈</sub>

</div>
