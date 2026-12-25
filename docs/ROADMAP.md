# Roadmap

k8scnvs is a local-first browser app for Kubernetes YAML, with optional local helpers for Helm and Kustomize rendering, read-only cluster state, telemetry and an optional AI assistant. For the full list of what works, see [Features](FEATURES.md).

## Shipped

- Import and edit multi-file YAML, folders and ZIP archives, with located diagnostics and Secret redaction.
- Declared and expected graphs with seven views, inspector, and SVG, PNG, PDF, JSON and YAML exports.
- Projects saved in the browser, with Secrets kept out by default.
- Learning Lab (27 lessons) and Simulation Lab, both labelled as simulated where relevant.
- Helm and Kustomize rendering through the optional rendering helper.
- Read-only cluster explorer, drift against the desired configuration, and telemetry and AI through the optional cluster helper.
- A container image with the app and optional helpers, and CI workflow definitions.

## Planned or not verified

These items are known gaps. None has a date.

- **Real GKE and EKS exec authentication.** The path is tested with fake plugins only. It needs a run against a real cluster before it is marked verified.
- **Live AI providers.** OpenAI and Ollama have only been tested with controlled fixtures. The AI output is always labelled unverified.
- **Quiet-machine performance gate.** Five consecutive production runs at or under 85 ms import and layout have not all passed. See [Performance](PERFORMANCE.md).
- **Hosted CI runs.** The workflows are checked statically. They have not yet run on GitHub-hosted runners.
- **Design tokens.** The stylesheet and [Design system](DESIGN_SYSTEM.md) differ in some token names and values.
- **Accessibility coverage.** Browser accessibility checks run in Chromium only. Forced-colour mode is not handled.
- **Unit tests for raster and download helpers.** These are covered only by the browser export tests.
- **Go race detector.** It needs CGO and a C compiler, which the current build host does not have.
- **CRD and custom resource schemas.** These report "schema unavailable" and are not validated.
- **Offline installable packaging.** Offline use works after the app assets are loaded. A service worker or installable package is not planned yet.
- **Incremental graph analysis.** Each analysis recomputes the whole variant. Partial updates would need evidence that stale and duplicate handling stays correct.

## Out of scope

These are deliberate limits, not missing features:

- Writes to a cluster. The cluster helper only discovers, gets, lists and watches.
- Reading Secret resources from a cluster.
- Fetching remote Helm charts, Kustomize bases or repositories. Only vendored content is rendered.
- Accounts, sign-in, or a hosted project service. Projects stay in the browser.

## Proposing a change

Open an issue before starting a large change, as described in [CONTRIBUTING.md](../CONTRIBUTING.md). Say which area it touches and whether it changes any of the out-of-scope limits above. Those limits need a clear reason to change.
