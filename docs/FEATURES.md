# Features

This page lists what k8scnvs does today, grouped by area. Each line states the capability and, where one exists, its limit. Status words follow the same key everywhere:

- **Partial**: works, with the limit stated.
- **Not verified**: tested with fixtures only, never run against the real external system.

## Import and projects

- Import a single YAML file, a folder, or a ZIP archive from the **Import** menu, or drop files on the page. Archives are checked for path traversal, entry count, actual decompressed size, depth and compression ratio while they are read. A rejected import leaves the current graph unchanged.
- Folder and ZIP import read only YAML entries. Other entries are not decompressed.
- Five example projects open as their own projects, from the **Import** menu, from **Start from an example** in **Saved projects**, and from search.
- Multiple files and tabs in one project, with dirty tracking and source-aware navigation.
- Resource identity is API group, kind, namespace and name. A duplicate in one variant is reported at both locations. Different variants may declare the same resource.
- Projects are saved in the browser (IndexedDB) with create, rename, reopen, delete, autosave, variants and saved layouts.
- Storage failures are shown explicitly: quota exceeded, blocked upgrade, unavailable storage, and conflicts between two open tabs. Newer data is never overwritten silently.
- Schema migration from older saved data keeps a readable backup.
- Saved data written under the earlier app name is migrated automatically on first load.
- **Limit:** browser storage is not secure credential storage. See Security and privacy.

## Search and interface

- A welcome page introduces the app on the first visit in a browser. Returning visitors, and anyone with saved work, go straight to the app. It is a rendered film that moves as you scroll. It shows still pictures for reduced motion, for data saving, without JavaScript, and when the film cannot load. A **Pause background motion** button stops the moving mist and grain.
- **Ctrl+K** (⌘K on a Mac), or the **Search** button, finds resources, pages, actions, graph views, examples and lessons.
- The editor sits below the diagram, beside it, or is hidden with **Diagram only**. A bar between them resizes the split by drag or arrow keys, with Home and End for the limits. Double-click resets it. The choice is remembered in the browser. **Limit:** the position buttons and the resize bar are hidden on screens 900 pixels wide or narrower.
- The theme follows the system setting until someone picks a theme. The choice is then remembered.
- What an edit changed appears in the status bar at the bottom of the page, and it can be dismissed.
- New cards rise once and new links draw once when an edit adds them. While the project has errors, the canvas shows a faint red haze, and the Diagnostics bar lists the errors.

- Studio guide: four first-run steps (edit, path, simulate, import). It can be hidden, and **Show the guide** in the command palette brings it back.
- Resource list: above 200 resources it groups by namespace. Groups start closed, and a search shows at most 200 rows.

## Editing and validation

- Monaco YAML editor with syntax markers, Find and Replace, and completion and formatting for bundled schemas. It loads lazily.
- Bundled strict Kubernetes v1.34.12 schemas for Pod, Service and Deployment, with 27 pinned schemas in total for supported kinds. The schemas work offline.
- Unknown resources, including CRDs, Gateway API, Knative and custom resources, report "schema unavailable" and stay editable. **Limit:** these are not validated.
- Located diagnostics for parse errors, invalid label and selector values, selector mismatches, targetPort problems and YAML 1.1 interoperability warnings.
- Last valid graph is kept when the YAML is invalid, and marked stale. A wholly invalid import shows "No valid configuration yet" and does not show the previous project.
- Analysis runs in a worker. Only the newest result is applied.
- The source editor and source download show the original text, which can include Secret values. This is deliberate.

## Graph and views

- Declared resources and expected children: Deployment to ReplicaSet to Pod, shown as dashed expected nodes. Expected Pods above the group threshold (10, or 1 above 150 expected Pods) collapse into an expandable group. A global cap of 5,000 expected nodes applies, with a cap of 500 Pods per workload. **Limit:** these are expected, not observed.
- Resource cards show the kind, name, namespace, replica count, containers with their images, and a category-coloured icon. Expected resources have a dashed border, observed resources a dotted border, and missing targets a red dashed border.
- Relationships from selectors, owner and reference fields, Pod templates, and namespace scoping. Pod templates of Deployments, ReplicaSets, StatefulSets, DaemonSets, Jobs and CronJobs add references to ConfigMaps, Secrets, PersistentVolumeClaims and ServiceAccounts, including projected volumes. A StatefulSet `serviceName` is linked when that Service exists. A missing target gets a warning that says `not found in this project`. A reference marked `optional: true` gets no warning. Name similarity is never used to match resources.
- Selectorless and ExternalName Services, and scaled-to-zero workloads, get factual explanations instead of false no-match warnings.
- StatefulSet ordinals and claims, DaemonSet scheduling on eligible Nodes, Job and CronJob expansion. CronJobs and empty Node sets create no invented Pods.
- Seven views of one graph: Application, Network, Workload, Cluster, Storage, Security and Namespace. They share the same nodes and edges. Manual positions persist across views and reloads.
- Namespace and Node boundaries, filters, search and relationship highlighting.
- Dragging, Ctrl or Cmd multi-select, zoom, fit, minimap, and automatic layout. Existing positions survive ordinary edits.
- Project map: above 200 resources in more than one namespace, the diagram opens on a map with one slab per namespace, grouped by folder. Open a namespace from its slab, or show everything at once.
- Far view: below 42% zoom a card shows its icon and name in large type, and a link is one line. Above 150 cards only what is on screen is drawn.
- Path: choosing a card lights what leads to it and what it needs, dims the rest, and a caption names the path. The light runs three times. It shows the direction of the relationship, not measured traffic, and it is off with reduced motion.
- Performance: analysis of 500 Pods finishes within the 200 ms target in every recorded run. Import and layout does not meet the 85 ms margin in every run. See [Performance](PERFORMANCE.md). **Partial.**

## Inspector

- Shows registry summaries, explanations, redacted annotations and configuration, and source relationships.
- Only the tabs that apply to the selected kind are shown.
- Keyboard use: Enter or Space opens an item, Escape closes the inspector and returns focus, Arrow, Home and End move between tabs.
- Secret values are redacted in the inspector. Scalar values are omitted from change summaries.

## Exports

- Export menu: Download YAML (current manifest), SVG, PNG and single-page PDF diagrams, and four JSON items: resource inventory, relationship data, project configuration and learning progress.
- Reports and diagrams never include Secret configuration.
- Source and project exports that contain Secrets require confirmation for each action.
- Simulated graphs are rejected by diagram and relationship exports.
- Learning progress export as JSON (`k8scnvs-learning-v1`), without source or simulation state.
- **Partial:** raster and download helpers have no dedicated unit tests. Browser export tests cover them.

## Learning Lab

- 27 lessons: 8 beginner, 10 intermediate and 9 advanced.
- Each lesson has eight parts: concept, editable YAML, live graph, resources, flow, experiment, knowledge check and practical challenge.
- An overall progress bar, and a **Next** button that moves to the next part or lesson.
- Lessons run in their own variant, so the Architecture source is kept.
- Progress is stored locally. It holds lesson IDs, answers, completion and timestamps only. Per-lesson and global reset are available.
- Advanced lessons on service mesh, GitOps and multi-cluster use labelled simulations. They do not claim live behaviour.

## Simulation Lab

- Six simulation families: scaling, Pod failure, scheduling, networking, storage and configuration errors (selectors, missing ConfigMaps, Secrets and keys, wrong namespaces, ports and targetPorts, PVC, PV and StorageClass problems, resource requests, and image-pull uncertainty).
- Every result is labelled Simulated and lists ordered evidence. Live outcomes are marked unknown.
- A before-and-after diagram shows added, removed, modified and unchanged resources. The text list is kept under "Resources and relationships as a list".
- Simulations never change the source YAML, and never write to a project or cluster.
- Invalid or stale input is blocked, not simulated.
- Steps play one after another, and can be paused and stepped.
- **Limit:** simulations use declared fields only. Live readiness, image pulls and scheduler decisions are not modelled.

## Helm and Kustomize

Requires the optional render helper (`npm run helper:dev`, or the container with `K8SCNVS_ENABLE_RENDER_HELPER=1`). Without it, the Helm Explorer shows a setup panel with copyable commands and a **Check again** button. Nothing is rendered.

- Helm rendering with the official Helm SDK: Chart.yaml, templates and helpers, values files applied in order, release name, namespace, Kubernetes version, API capabilities, and vendored local dependencies.
- Kustomize rendering with the official Kustomize SDK: bases, overlays, patches, generators, namespaces, common labels and image transforms.
- **Limit:** remote chart repositories, remote Kustomize bases and resources are never downloaded. Vendored remote dependencies render with a warning. Missing remote content fails with a "not downloaded" message and no partial graph.
- **Limit:** Helm plugins, post-renderers, Helm inflation and Kustomize exec and function plugins are disabled.
- Chart and overlay folders, ZIP, tar and tgz files are imported with bounded limits. Vendored packed charts are unpacked, up to four levels deep.
- Values and patch files are edited in Monaco.
- Only a successful render creates or replaces a rendered variant. Failures and cancellations keep the current source and graph.
- Named snapshots compare renders with a graph diff of added, removed and modified resources, and of replicas, images, ports, requests, limits and references. Scalar old and new values are omitted.
- Rendering runs with a 10-second deadline, two active jobs and eight queued, and can be cancelled.
- **Limit:** Go race detector runs were not possible on the build host (no CGO). Linux helper binaries are executed only by the container smoke test.

## Cluster Explorer

Requires the optional cluster helper (`npm run cluster:dev`). Ordinary `npm run dev` does not start it. Without it, the page shows a setup panel with copyable commands and a **Check again** button.

- Kubeconfig file or manual token. The token path accepts a short-lived ServiceAccount TokenRequest token with an HTTPS server and an inline CA. The credential is kept in memory and is not written to storage.
- The user selects a context before any connection.
- Read-only discovery, Get, List and Watch over an allowlist of resource kinds. No writes, exec, logs, proxies or impersonation.
- Secret resources are never listed or watched.
- Snapshots and watches keep resourceVersion, UID, generation and observed-at provenance. Watches resume, relist after HTTP 410, and handle bookmarks.
- Six-state drift against the desired configuration: matching, modified, desired-only, observed-only, stale and unknown. Stale observations are never shown as current. Server defaults and static YAML status do not count as drift.
- Disconnect closes watches and clears the observed state from view. It never deletes desired source.
- Cloud exec plugins for GKE and EKS are default-off. A confirmation dialog shows the exact command and API server for each context before it runs. GKE accepts only Application Default Credentials mode. AWS accepts only fixed `eks get-token` arguments.
- **Not verified:** real GKE and EKS clusters. The exec path is tested with fake plugins only.
- Real kind workloads, RBAC denials and watch reconnects were checked in a local kind cluster. The check is a manual script, not part of CI.

## Telemetry

- Real Prometheus queries (instant and range PromQL) through `K8SCNVS_PROMETHEUS_URL`, a literal loopback origin set at helper start.
- OpenTelemetry metrics through `K8SCNVS_OTEL_URL`, read through an OpenTelemetry Collector Prometheus exporter. This is not a native OTLP query protocol.
- Prometheus and OpenTelemetry are shown as separate providers.
- Traffic is shown only from returned series with positive points and labels that resolve to observed Services.
- No result, empty series, missing points, unresolved labels, partial data or provider failure is shown as healthy zero traffic. Each has its own explicit state.
- Queries are bounded by duration, range, steps, series, points, bytes and concurrency.
- **Limit:** provider latency and production-scale data have not been measured.

## AI assistant

- Off by default. Provider and model come only from the helper environment: `K8SCNVS_AI_PROVIDER`, `K8SCNVS_AI_MODEL`, and `K8SCNVS_AI_API_KEY` for OpenAI.
- Ollama uses the fixed loopback address `http://127.0.0.1:11434`. OpenAI uses the fixed HTTPS endpoint `https://api.openai.com:443`. No other destination can be set.
- The user selects at most eight drift entries and asks a question. The exact serialized context is shown before sending.
- Every request needs a fresh consent tick. The tick is cleared after each send.
- Secrets, credentials, unsafe manifest text and unselected resources are rejected or left out before any provider call.
- The assistant has no tools. It cannot write to a cluster, fetch URLs, export or change projects.
- Every answer is labelled **NOT VERIFIED**. AI output never counts as observation, drift, traffic or verified export.
- **Not verified:** live OpenAI or Ollama models. Tests use controlled local fixtures only.

## Security and privacy

- No manifest, file, rendered output or cluster data is sent to a remote service. The app does not call a CDN at runtime. Monaco, schemas, workers and fonts are bundled locally.
- YAML input is limited to 4 MiB and 1,000 documents per file. YAML aliases are limited to 100. Merge keys and aliases are rejected in rendered output.
- Secrets are not saved in browser storage by default. Secret-containing files show a "Not saved" state. Opt-in persistence is explicit. Revoking it removes the stored Secret source.
- Secret fields are redacted in the graph, the inspector, reports, change summaries and rendered output. Parser messages are redacted too.
- **Limit:** redaction is a display guarantee, not encryption. Browser storage is not secure credential storage.
- Helper access is limited to loopback, with exact Host and Origin checks and a per-start 256-bit session token. Details are in [Architecture](ARCHITECTURE.md).
- The production server sends a Content-Security-Policy on every response, along with `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`.
- The app links to its source repository and third-party notices from the About dialog.
- **Limit:** consent and cloud-exec confirmation are UI controls. They do not protect against a compromised page that holds the session token.

## Accessibility

- Dark and light themes. The app follows the system setting until a theme is picked.
- Stronger muted text and borders when the system asks for more contrast (`prefers-contrast: more`).
- Reduced-motion and reduced-transparency settings are respected.
- Axe checks at 375, 768 and 1280 px in both themes, in Chromium.
- Reduced-motion behaviour is tested in both themes for graph fit and CSS durations.
- On narrow screens the explorer becomes a modal drawer with focus restored on close.
- Icon-only controls have accessible names. Category and state use text or shape as well as colour.
- **Limit:** coverage is Chromium only. Forced-colour mode is not handled. Exhaustive keyboard and cross-browser coverage is not claimed.
