# k8scnvs user guide

This is the reference for every area of k8scnvs. If you are new, start with the [tutorial](TUTORIAL.md). For problems, see [troubleshooting](TROUBLESHOOTING.md).

![The k8scnvs overview](media/app-overview.png)

## Contents

1. [Interface tour](#interface-tour)
2. [Importing](#importing)
3. [Canvas and layout](#canvas-and-layout)
4. [Views](#views)
5. [Inspector](#inspector)
6. [Editor and validation](#editor-and-validation)
7. [Diagnostics catalogue](#diagnostics-catalogue)
8. [Projects and persistence](#projects-and-persistence)
9. [Export formats](#export-formats)
10. [Learning Lab](#learning-lab)
11. [Simulation Lab](#simulation-lab)
12. [Helm and Kustomize](#helm-and-kustomize)
13. [Cluster Explorer](#cluster-explorer)
14. [AI](#ai)
15. [Telemetry](#telemetry)
16. [Keyboard shortcuts](#keyboard-shortcuts)
17. [Themes and accessibility](#themes-and-accessibility)
18. [Privacy and security model](#privacy-and-security-model)
19. [Configuration](#configuration)
20. [Limits](#limits)

## Interface tour

The first time you open k8scnvs in a browser, a **welcome page** introduces it. Click **Open Studio** to go to the app. After that, k8scnvs opens in the app straight away. The welcome page is a film that moves as you scroll. Its **Pause background motion** button stops the moving mist and grain. The welcome page stays at `/welcome/`, and **About** links to it.

**Top bar**, left to right:

- The k8scnvs name.
- The project name and the current file. Click it to open **Saved projects**.
- A save status: **Saved locally**, **Saving…**, **Not saved**, **Save conflict**, or **Storage unavailable**.
- **Search** with the shortcut **Ctrl+K** (**⌘K** on a Mac). It finds resources, pages, actions, graph views, examples and lessons.
- **Import**, a menu with **YAML file**, **Folder**, **ZIP archive** and **Example projects**.
- **Export**, a menu with the download and export items described in [Export formats](#export-formats).
- A theme button. It reads **Switch to light theme** or **Switch to dark theme**.

After an import, the top bar can show a notice with **Undo import**.

![Search, with results for the word service](media/search.png)

**Left rail** (Product navigation): **Architecture Studio**, **Learning Lab**, **Simulation Lab**, **Helm Explorer** and **Cluster Explorer**. **About** is at the bottom of the rail. It shows the version, the keyboard shortcuts and links to the user guide, release notes, the issue tracker and the source code.

**Architecture Studio** holds these parts:

- A project explorer with a **Files** list and a **Search resources** field. Above 200 resources it groups by namespace; groups start closed, and a search shows at most 200 rows.
- The graph, with its toolbar and the diagram controls.
- The YAML editor.
- An inspector that opens when you select something.
- A **Diagnostics** bar at the bottom. It shows the error and warning counts, then the declared, expected and relationship counts. The status bar at the bottom shows what the last edit changed. While the project has errors, the canvas behind the diagram turns a faint red, and the Diagnostics bar lists those errors.

On narrow screens the explorer opens from a button in the top bar.

The **Studio guide** shows four first steps. It can be hidden; **Show the guide** in the command palette brings it back.

## Importing

Use the **Import** menu in the top bar.

| Menu item | Accepts | Notes |
| --- | --- | --- |
| **YAML file** | one `.yaml` or `.yml` file | Replaces the workspace file. Max 4 MiB. |
| **Folder** | a folder, YAML files only | Other files are skipped. Paths keep their folder structure. |
| **ZIP archive** | one `.zip` | Streamed and checked while decompressing. |
| **Example projects** | one of five built-in projects | Opens as its own project. See below. |

You can also drop `.yaml`, `.yml` or `.zip` files anywhere on the Architecture page. kubeconfig files are refused, because they hold cluster credentials.

**Example projects** are five ready-made projects:

- **Storefront**
- **Web shop in three tiers**
- **Jobs and scheduled work**
- **Team access and network rules**
- **Find the bugs**, a practice project with three mistakes to find and fix in Diagnostics.

![The example projects, each with a small diagram](media/examples.png)

Each one opens as a new project. The project you have open stays saved. The same examples are listed under **Start from an example** in **Saved projects**, and they appear in search under **Examples**.

Multi-document YAML and `List` kinds are supported. If you have unsaved changes, or a Secret file that is not saved, k8scnvs asks before replacing them. If you edit, rename or move something while a file is being read, the import is cancelled and your newer work is kept.

After an import replaces your own work, the notice offers **Undo import**. It stays available until you edit the imported files.

Failed imports keep your current graph.

Limits for folders and ZIP files (from `src/ingestion/archives.ts`):

| Limit | Value |
| --- | --- |
| ZIP file size (compressed) | 10 MiB |
| Entries (files) | 500 |
| One YAML file | 4 MiB |
| Total uncompressed size | 16 MiB |
| Compression ratio | 200:1 |
| Path depth | 10 segments |
| ZIP decompression time | 30 seconds |

Rejected paths: null bytes, absolute paths or drive letters, `..` traversal, duplicate paths. YAML must be valid UTF-8. A ZIP or folder with no `.yaml` or `.yml` files is an error. The parser limits one manifest to 4 MiB and 1,000 documents.

You can also create files in the editor with the **New YAML file** button.

## Canvas and layout

![The canvas](media/app-overview.png)

- **Resource cards** all use one design. Each card shows an icon tile in the colour of its category, the kind, the name, a line with the namespace and, for workloads, the replica count, a short description, and the containers with their images.
- **Declared** resources come from your YAML and have no badge. **Expected** resources are derived. They carry an **expected** badge and a dashed border. Deployments expand to a ReplicaSet and Pods. Expected Pods above the group threshold become one expandable group: more than 10 while the project has 150 expected Pods or fewer, and more than 1 above that. A workload shows at most 500 expected Pods, and the whole graph at most 5,000 expected nodes, with a warning when capped.
- **Observed** resources from a cluster have a dotted border.
- **Missing** targets are drawn with a red dashed border. They say `not found in this project`.
- **Edge types**: `explicit` (declared field, including Pod template references), `selector` (label selector match), `inferred` (derived, for example Deployment to ReplicaSet), `unresolved` (target not found in this project), `observed` (from a cluster).
- **Graph toolbar**: the **Graph view** dropdown, **Highlight relationship type**, **Filter resources**, the editor position buttons, zoom out and zoom in buttons with the zoom percentage, **Fit view** and **Auto layout** (ELK). Zoom runs from 0.2 to 1.8. A minimap is also shown.
- **Dragging** a node saves its position with the project variant. Shift-drag or Ctrl/Cmd-click selects several nodes.
- Namespace and cluster views draw boundaries you can collapse.
- If automatic layout fails, the canvas says so and offers a retry.
- **Project map.** Above 200 resources in more than one namespace, the Studio opens on a map with one slab per namespace, grouped by the folder its resources came from. Press a slab to open that namespace with what it is linked to. **Show everything at once** shows all of them. A resource chosen in the explorer opens its namespace. The **Project map** heading leads back.
- **Far view.** Below 42% zoom a card shows its icon and name in large type, and a link is one line. Above 150 cards only what is on screen is drawn.
- **Path.** Choose a card to light what leads to it and what it needs. The rest of the diagram dims, and a caption names the path. The light runs three times and shows the direction of the relationship, not measured traffic. It is off with reduced motion.

### Pod template relationships

Deployments, ReplicaSets, StatefulSets, DaemonSets, Jobs and CronJobs are read for what their Pods use. The relationships come from their Pod template, and they include:

- ConfigMaps and Secrets used as volumes, including projected volumes, as environment values, or as image pull secrets.
- PersistentVolumeClaims used as volumes.
- ServiceAccounts used by the Pods.
- For a StatefulSet, the `serviceName` Service, when that Service exists.

A missing target gets a warning. A reference marked `optional: true` does not get a warning. Shown in the diagram, these are `explicit` relationships.

### Editor position

![The YAML editor beside the diagram](media/editor-beside.png)

The editor can sit **below the diagram**, **beside the diagram**, or be hidden with **Diagram only**. Use the three editor position buttons in the graph toolbar.

- Drag the bar between the diagram and the editor to resize them. Use the arrow keys when the bar has focus. Up and Down change the split when the editor is below. Left and Right change it when the editor is beside. Home and End move to the smallest and largest diagram share. Double-click resets the split.
- Your choice of position and split is remembered in this browser.
- On screens 900 pixels wide or narrower, the position buttons and the bar are hidden. The diagram, the editor and the details stack one below the other.

## Views

Choose with the **Graph view** dropdown. All views show the same resources.

| View | Shows |
| --- | --- |
| Application architecture | everything |
| Network flow | network resources and what they touch |
| Workload hierarchy | workloads and their relationships |
| Cluster infrastructure | cluster-scoped resources |
| Storage architecture | storage resources and what they touch |
| Security relationships | security and configuration resources |
| Namespace view | everything, grouped by namespace |

## Inspector

Select a node, an edge, or an explorer row. The inspector opens beside the graph. Tabs for a node:

- **Overview**: kind, name, namespace, API version, provenance, source `file:line`, replicas, labels, annotations, containers.
- **Configuration**: redacted configuration (shown when there is any).
- **Relationships**: incoming and outgoing edges. Click one to jump.
- **YAML**: the redacted source object. Expected nodes say they have no YAML of their own.
- **Explanation**: a concept summary, and a note that expected is not observed.

An edge inspector shows the relationship type, label, and "Why this relationship exists".

Close with the **Close inspector** button or Escape.

## Editor and validation

The editor is Monaco with YAML support: syntax highlighting, folding, find and replace, completion, formatting, and schema markers. It works offline, with local workers.

- 27 pinned Kubernetes v1.34.12 schemas validate common built-in kinds. CRDs, Gateway API, Knative, and other custom resources report `schema unavailable` (informational) and stay editable. If a schema cannot be loaded, for example after losing the connection, a warning names the resource that was not checked.
- Analysis re-runs shortly after you stop typing.
- Invalid YAML keeps the last valid graph with the banner "Showing last valid configuration". Valid files stay current next to invalid ones.
- After an edit changes the graph, the status bar at the bottom shows **What changed**. It lists field paths, never scalar values. Click **Dismiss what changed** to hide it.
- The buttons beside the tabs add, rename and delete files. Deleting asks first and cannot be undone; a project always keeps at least one file.
- Tabs along the top of the editor switch files. A "Not saved" label marks a Secret file that will not persist.

![Validation in the editor](media/editor-validation.png)

## Diagnostics catalogue

Open the **Diagnostics** bar. Each row has a severity (`error`, `warning`, `info`), a message, and a `file:line` button that jumps to the source. Ids with a `${...}` part get a suffix such as a document index or a resource id. Rules below are from `src/core`.

### Input and YAML

| Id | Sev | Message |
| --- | --- | --- |
| `manifest-size-limit` | error | Manifest input exceeds the 4 MiB size limit. |
| `manifest-document-limit` | error | Manifest contains N documents; the limit is 1,000. |
| `manifest-parse-failure` | error | Unable to parse manifest: ... |
| `yaml-error-<doc>-<n>` | error | YAML syntax error in document N: ... |
| `yaml-warning-<doc>-<n>` | warning | YAML warning in document N: ... |
| `yaml-value-error-<doc>` | error | Unable to resolve YAML document N: ... |
| `yaml-11-value-...` | warning | `<path>` uses unquoted "..."; YAML 1.1 parsers may read it as a boolean ... Quote it for interoperability. |
| `resource-mapping-<doc>` | error | Document N must contain a Kubernetes resource mapping. |
| `resource-item-mapping-<doc>-<item>` | error | Document N item M must contain a Kubernetes resource mapping. |
| `list-items-<doc>` | error | `<kind>` in document N requires an items array. |

### Resource identity

| Id | Sev | Message |
| --- | --- | --- |
| `resource-apiVersion-<doc>` | error | Document N requires a non-empty string apiVersion. |
| `resource-kind-<doc>` | error | Document N requires a non-empty string kind. |
| `resource-name-<doc>` | error | Document N requires metadata.name or metadata.generateName as a non-empty string. |
| `resource-namespace-<doc>` | error | Document N metadata.namespace must be a string when provided. |
| `resource-spec-<doc>` | error | `<kind>` "name" spec must be a mapping when provided. |
| `duplicate-resource-<doc>`, `duplicate-resource-set-...` | error | Duplicate `<kind>` "name"; first declared in F at line L; duplicate declared in F2 at line L2. |
| `string-map-...` | error | `<kind>` "name" `<path>` must be a mapping of string values. |
| `string-value-...` | error | `<kind>` "name" `<path>` must be a string; received ... |

### Selectors and workloads

| Id | Sev | Message |
| --- | --- | --- |
| `selector-expressions-<id>` | error | ... spec.selector.matchExpressions must be an array. |
| `selector-expression-key-<id>-<i>` | error | ... .key must be a non-empty string. |
| `selector-expression-operator-<id>-<i>` | error | ... .operator must be In, NotIn, Exists, or DoesNotExist. |
| `selector-expression-values-<id>-<i>` | error | ... .values must be a non-empty string array for In/NotIn, or omitted or empty for Exists/DoesNotExist. |
| `workload-selector-required-<id>` | error | ... requires spec.selector with matchLabels and/or matchExpressions. |
| `workload-selector-empty-<id>` | error | ... requires at least one selector requirement. |
| `workload-selector-mismatch-<id>` | error | ... selector does not match its own template labels. |
| `deployment-replicas-<id>` | error | Deployment "name" spec.replicas must be a nonnegative finite integer. |
| `deployment-pod-truncation-<id>` | warning | Deployment "name" declares N replicas; rendering M expected Pods and omitting the additional expected Pods. |
| `global-expected-node-cap`, `global-expected-node-cap-<id>` | warning | The global expected-node cap of 5,000 was reached; additional expected resources are omitted. |

### Services and references

| Id | Sev | Message |
| --- | --- | --- |
| `service-ports-<id>` | error | Service "name" spec.ports must be an array. |
| `service-port-<id>-<i>` | error | ... must be a mapping. |
| `service-port-number-<id>-<i>` | error | ... .port must be an integer from 1 to 65535. |
| `service-target-port-number-...` | error | ... .targetPort must be an integer from 1 to 65535. |
| `service-target-port-name-...` | error | ... .targetPort must be a valid non-empty port name. |
| `service-target-port-type-...` | error | ... .targetPort must be a number or a non-empty port name. |
| `service-target-port-mismatch-...` | warning | Service "name" targetPort N does not match any declared containerPort on selected Pods; containerPort is informational ... |
| `service-target-port-unresolved-...` | warning | Unresolved named targetPort "x" on Service "name": no selected Pod container declares that port name. |
| `service-no-matching-pods-<id>` | warning | Service "name" selector {...} matched no declared or expected Pods in its namespace. |
| `service-scaled-zero-<id>` | warning | ... matched no declared or expected Pods because the matching workload is scaled to 0. |
| `service-daemonset-<id>` | info | Service "name" selects the Pods of DaemonSet "name"; none are shown because this project declares no Nodes. |
| `service-external-name-<id>` | info | ExternalName Service "name" maps its cluster DNS name to ... using a CNAME record; it does not select Pods. |
| `service-selectorless-<id>` | info | Service "name" has no selector; EndpointSlice objects are not created automatically and must be managed separately. |
| `unresolved-<id>-<path>` | warning | not found in this project: ... (path). |
| `document-stale-...`, `document-no-valid-...` | info | `<Document N>` is invalid; showing its last valid configuration. Or: `<Document N>` has no valid configuration yet. |

Schema diagnostics (from the bundled v1.34.12 schemas) also appear in this list, as do `schema unavailable` notes for kinds without a schema.

The Simulation Lab "Configuration errors" scenario reports further review items such as selector mismatch, port resolution, missing keys in referenced ConfigMaps or Secrets, missing StorageClass, resource requests, and image pull uncertainty. These are Simulated, not diagnostics.

## Projects and persistence

Projects live in this browser's IndexedDB (database `k8scnvs-projects`). Click the project name to open **Saved projects**:

- **Rename current project** and **Create new project**.
- **Projects on this browser**, each with **Open** and a delete button. Delete asks for confirmation and cannot be undone. The open project is marked **Open now**.
- **Variants**: alternative configurations of one project, with **Create variant**. Helm and Kustomize renders and lessons use variants.
- **Persist raw Secret source in this browser**: off by default.
- **Retry save** appears when saving fails.
- **Start from an example**, which lists the five example projects.

Autosave runs shortly after each change. States: saved, saving, conflict (another tab changed the project), and storage unavailable (blocked or full browser storage). Closing the page warns if there are unsaved changes or Secret files that were not saved.

![Saved projects](media/projects.png)

Stored in the browser besides projects:

| Where | What |
| --- | --- |
| localStorage `k8scnvs-theme` | dark or light. Written only after you pick a theme. |
| localStorage `k8scnvs-welcomed` | that the welcome page was shown |
| localStorage `k8scnvs-workbench` | editor position and the diagram and editor split |
| localStorage `k8scnvs-learning-v1:<project>` | lesson, part, and answer ids |
| sessionStorage | helper session pairing, cleared when the tab closes |

Older data from the previous product name is migrated on first start.

**What is never stored:** Secret values (unless you opt in), kubeconfigs, tokens, CA data, provider keys, observed cluster state, and AI context. Opting in stores raw Secret source in IndexedDB without encryption.

## Export formats

Use the **Export** menu in the top bar. **Download YAML (current manifest)** is the first item in it.

| Item | Format | Contents |
| --- | --- | --- |
| Download YAML (current manifest) | YAML | Current file, asks first if Secrets may be included |
| SVG diagram | `.svg` | Selected view, saved layout, current theme |
| PNG diagram | `.png` | Same, rasterised |
| PDF diagram | `.pdf` | Single page, raster (not selectable text) |
| Resource inventory (JSON) | JSON | Allowlisted fields, no raw Secret configuration |
| Relationship data (JSON) | JSON | Edges with types and evidence |
| Project configuration (JSON) | JSON | Full project, asks first if Secrets may be included |
| Learning progress (JSON) | JSON | Sanitised lesson ids |

The diagram items are disabled when the graph is empty. Search, highlight, collapse state, and simulation overlays are not in exports.

![The export menu](media/export-menu.png)

## Learning Lab

27 lessons: 8 beginner, 10 intermediate, 9 advanced. Each has eight parts: Concept, Example YAML, Live diagram, Resources, Execution flow, Experiment, Knowledge check, Practical challenge.

- **Start lesson**, **Resume lesson**, or **Reload lesson** loads the lesson's own variant. Your Architecture Studio variant is preserved and restored when you go back.
- An overall progress bar shows how far you have got across all lessons.
- **Experiment** gives a find and replace to apply in the real editor, then shows what changed.
- **Practical challenge** has a **Validate against the real graph** button. Some challenges need a helper or a cluster instead and say so.
- **Mark part complete** (it shows **Part complete** once done), **Reset lesson**, **Reset all progress**.
- A **Next** button moves to the next part, or to the next lesson after the last part. It reads **Next: <part name>** or **Next lesson: <lesson title>**.
- Some lessons have a **Simulated cluster context** picker.

Progress saves lesson, part, and answer ids only.

![The Learning Lab](media/learning-lab.png)

## Simulation Lab

Six scenarios run as pure functions on your current YAML: **Replica scaling**, **Pod failure**, **Scheduling**, **Networking**, **Storage**, **Configuration errors**. Pick a scenario, a **Resource**, and for scaling **Desired replicas** (0 to 100). Results show a summary, ordered steps with a status (`expected`, `blocked`, `unknown`) and evidence.

The result shows a before-and-after diagram. It marks resources and relationships as added, removed, modified or unchanged. The text list is kept under **Resources and relationships as a list**. **Edit current YAML** opens the editor in the lab.

Every result is labelled **Simulated**. Source YAML is unchanged, runtime state is shown as unknown, and overlays are not exported.

![The Simulation Lab](media/simulation-lab.png)

Steps play one after another. Use the Play or Pause button, and Previous or Next, to step through them.

## Helm and Kustomize

Needs the optional render helper. **Off by default.** Enable it with `npm run helper:dev -- --host 127.0.0.1 --port 5173` (needs Go) or `K8SCNVS_ENABLE_RENDER_HELPER=1` in the container.

Open **Helm Explorer**. The status in the page header reads "Checking for the helper…", then "Helper connected" or "Helper not running".

If the helper is not running, the page shows a setup panel called **Turn on the render helper**. It has copyable commands for Docker and for source, and a **Check again** button. Start the helper, then click **Check again**. You can still import a chart while the helper is off.

- **Helm charts** tab: **Import folder** or **Import archive** (`.zip`, `.tgz`, `.tar`, `.tar.gz`). Set Release name, Namespace, Kubernetes version and API versions, tick Values overrides, name the Configuration name, and click **Render chart**.
- **Kustomize** tab: import a folder or archive, pick an **Overlay**, click **Render overlay**.
- Edit values or source files in the built-in editor. Templates and patches stay separate from output.
- Click **Cancel render** to stop a render.
- Named snapshots can be compared with **Compare renders** after you pick **Compare from** and **Compare to**. The diff graph marks added, removed, and modified resources.
- **Open rendered architecture** creates a variant in Architecture Studio.

A render stops after 10 seconds, and the page reports that the helper timed out after 15 seconds.

Remote dependencies and bases are never downloaded; plugins, post-renderers, repository updates and cluster lookups are disabled. Rendered YAML aliases and merge keys are rejected. Render archives share the same size, count, depth, and ratio limits as imports, with an extra 16 MiB tar stream cap.

![Helm Explorer](media/helm-explorer.png)

## Cluster Explorer

Needs the optional cluster helper. **Off by default.** Start it with `npm run cluster:dev -- --host 127.0.0.1 --port 5173` or `K8SCNVS_ENABLE_CLUSTER_HELPER=1` in the container. The header reads "Helper connected" when it is ready.

If the helper is not running, the page shows **Turn on the cluster helper**, with the same copyable commands and a **Check again** button.

### Credentials model

Choose a source with **Kubeconfig file** or **Manual token**. Credentials stay in memory. They are not stored, logged, or sent to AI or telemetry. **Disconnect** clears them. See [CLUSTER_CREDENTIALS.md](CLUSTER_CREDENTIALS.md) for RBAC.

A kubeconfig must use HTTPS, an inline CA (`certificate-authority-data`), and inline or token credentials. It is rejected if it has `insecure-skip-tls-verify`, `proxy-url`, a CA file path, a non-HTTPS server or one with userinfo, query, or fragment, an `auth-provider`, client certificate or key file paths, `tokenFile`, impersonation, or `exec` (except the confirmed cloud shapes below). It must also be 1 MiB or smaller, with every context resolving to a cluster and user, and valid namespaces. Details in [troubleshooting](TROUBLESHOOTING.md#kubeconfig-rejected).

Use **Choose kubeconfig** to pick a file. When it loads, the page reports how many contexts it found, without storing the file.

**Manual token** form: API server URL, CA certificate (PEM), ServiceAccount token (up to 4096 characters), and optional default namespace. **Connect with token** builds a kubeconfig in memory.

**Cloud exec (NOT VERIFIED).** Only `gke-gcloud-auth-plugin` with `--use_application_default_credentials`, and a fixed `aws eks get-token` shape, are accepted. You must confirm the exact plan per context in the **Confirm cloud credential plugin** dialog, with **Confirm and read snapshot** or **Cancel cloud exec**. Real GKE and EKS are NOT VERIFIED. The container has no cloud CLIs.

### What is read

After picking a **Context** and an optional **Namespace (optional)**, click **Read cluster snapshot** (later **Refresh snapshot**). The helper does discovery, Get, List, and Watch only, over an allowlist of kinds:

Pods, Services, Nodes, Namespaces, ConfigMaps, PersistentVolumeClaims, PersistentVolumes, ServiceAccounts, ResourceQuotas, LimitRanges, Deployments, ReplicaSets, StatefulSets, DaemonSets, Jobs, CronJobs, EndpointSlices, Ingresses, NetworkPolicies, StorageClasses, HorizontalPodAutoscalers, PriorityClasses, Roles, RoleBindings, ClusterRoles, ClusterRoleBindings.

**Secrets are never read.** Nothing is written. A snapshot is capped at 500 resources and 8 MiB of source, and times out after 15 seconds. Missing RBAC permissions show as warnings that name the resource your identity may not list. Each snapshot shows server version, observed time, and collection times.

The graph shows observed nodes, and a **Desired / observed drift** table compares them to your project: `matching`, `modified`, `desired-only`, `observed-only`, `stale`, `unknown`. Only field paths are shown, not values. Observed-only fields are not confirmed drift. An old snapshot is labelled stale.

### Watch limits

**Start watch** opens typed watches. **Stop watch** closes them. Context and namespace are locked while a watch runs. The status line reads **Watch status**. The watch handles bookmarks, reconnects and resumes, HTTP 410 expiry (relist), and chunked relists. Limits: 1024 events and 9 MiB per connection, and 1 MiB per event. Hitting a limit stops the watch with a message.

![Cluster Explorer](media/cluster-explorer.png)

## AI

Optional, off by default, and **Live AI is NOT VERIFIED** (fixture tests only). The **Grounded AI assistant** panel is in Cluster Explorer after a snapshot.

- Providers: `ollama` (fixed `http://127.0.0.1:11434`, local processing) or `openai` (fixed `https://api.openai.com:443`, remote processing). The panel shows which one is in use. There is no custom destination.
- You pick up to 8 drift entries under **Drift entries for AI context**. Only those entries plus the current telemetry result can be included. Maximum context 64 KiB, question up to 2048 UTF-8 bytes. Requests time out after 35 seconds.
- Context is sanitised first: Secret and credential-like keys and values, kubeconfigs, tokens, PEM material, and last-applied configuration are dropped.
- **Exact serialized AI context** shows what will be sent. You must tick the consent box for every request, then click **Send to AI**.
- Answers are labelled **NOT VERIFIED** and show the real responding provider. There are no tools: no shell, no cluster writes, no network fetch, no project changes.

![AI consent](media/ai-consent.png)

## Telemetry

Set `K8SCNVS_PROMETHEUS_URL` and/or `K8SCNVS_OTEL_URL` when starting the cluster helper. Each must be an HTTP(S) literal-loopback origin with an explicit port, for example `http://127.0.0.1:9090`. `K8SCNVS_OTEL_URL` points at an OpenTelemetry Collector's Prometheus exporter.

The **Measured telemetry** panel offers a **Telemetry provider**, a **Recording window** (Instant or a range), **Step (seconds)**, and a **PromQL query** field. Results show provider, query time, warnings, and a series table with allowlisted labels and the actual points. An **Observed traffic projection** is drawn only for series that resolve to observed resources. Series that do not resolve are listed as unresolved. No series, empty points, unresolved series, and provider failures never appear as "zero traffic". Queries time out after 8 seconds and responses are capped at 1 MiB. Prometheus and OpenTelemetry overlays stay distinct.

## Keyboard shortcuts

k8scnvs defines a small set. The editor also has Monaco's standard keys.

| Keys | Where | Action |
| --- | --- | --- |
| Ctrl+K (⌘K on Mac) | everywhere | Search resources, pages, actions, graph views, examples and lessons. |
| Tab / Shift+Tab | everywhere | Move focus. Nodes and edges are focusable. The first stop on the Architecture page is **Skip to YAML editor**. |
| Ctrl+Space | editor | Suggest field names. They also appear as you type. Enter or Tab accepts one; Escape closes the list. |
| Ctrl+M (Ctrl+Shift+M on Mac) | editor | Let Tab leave the YAML editor instead of indenting. |
| Ctrl+H | editor | Find and replace (Monaco). |
| Enter or Space | focused node or edge | Select it and open the inspector. |
| Escape | menu, inspector or mobile explorer open | Close it and return focus. |
| Left / Right | inspector, lesson, renderer tabs, source file tabs | Previous or next tab (wraps). |
| Home / End | those tab lists | First or last tab. |
| Arrow keys | selected resource on the diagram | Move it. |
| Arrow keys, Home / End | editor position bar | Resize the diagram and editor. |
| Shift-drag | canvas | Box-select. |
| Ctrl or Cmd + click | canvas | Add to the selection. |

## Themes and accessibility

- The theme follows your system setting until you pick one with the theme button in the top bar. After that, your choice is remembered in this browser.
- Dark and light themes both have full contrast.
- With the system setting for more contrast, the muted text and borders become stronger.
- Reduced motion is respected: graph fits and CSS transitions are shortened, and the motion that explains a change is removed. Reduced transparency is also respected.
- New cards rise and new links draw once, when an edit adds them. They do not repeat when you change view. To turn this off, use your system setting for reduced motion.
- Keyboard paths for the graph, inspector, tabs, and dialogs. Icon-only buttons have labels. Status messages use live regions.
- Colour is never the only signal: resource cards carry their kind, and edges carry their types.
- Automated axe checks cover the main pages in both themes. This is not a full accessibility audit.

![Dark and light themes](media/demo-theme.png)

## Privacy and security model

- **Local first.** Editing, validation, learning, simulation, and exports run in your browser. No account, backend, or telemetry from k8scnvs.
- **Nothing leaves without consent.** The optional helpers talk only to loopback, your selected API server, configured telemetry origins, and, after per-request consent, the AI provider.
- **Secrets** are redacted in the graph, inspector, reports, and AI context. They are not saved unless you opt in. The editor and confirmed YAML or project exports can still contain what you typed. k8scnvs is not encrypted credential storage.
- **Helpers** use per-start session tokens, and require one trusted OS user per machine or network namespace. Do not run them on shared multi-user hosts.
- **Containers** should publish only on `127.0.0.1`.

More: [SECURITY_REVIEW.md](SECURITY_REVIEW.md), [CONTAINER.md](CONTAINER.md).

## Configuration

Helpers are configured only by environment variables at start. These exist in the code:

| Variable | Used by | Meaning |
| --- | --- | --- |
| `K8SCNVS_ENABLE_RENDER_HELPER` | container | `1` starts the Helm/Kustomize helper. Any other value does not. |
| `K8SCNVS_ENABLE_CLUSTER_HELPER` | container | `1` starts the cluster helper. Any other value does not. |
| `K8SCNVS_PROMETHEUS_URL` | cluster helper | Prometheus origin, for example `http://127.0.0.1:9090`. |
| `K8SCNVS_OTEL_URL` | cluster helper | OpenTelemetry Collector Prometheus exporter origin. |
| `K8SCNVS_AI_PROVIDER` | cluster helper | `ollama` or `openai`. Needs `K8SCNVS_AI_MODEL`. |
| `K8SCNVS_AI_MODEL` | cluster helper | Model name, for example `llama3.2`. |
| `K8SCNVS_AI_API_KEY` | cluster helper | OpenAI only. Must be absent for Ollama. |

The launchers set other `K8SCNVS_*` names internally (session file and origin). Do not set them yourself.

In the container, the server listens on port 8080. Its helpers are on private container-loopback ports.

## Limits

| Area | Limit |
| --- | --- |
| One manifest or file | 4 MiB, 1,000 documents |
| ZIP / folder import | 10 MiB ZIP, 500 entries, 16 MiB total, 200:1 ratio, depth 10 |
| Files for rendering | 10 MiB archive, 200 files, 1 MiB per file, 8 MiB total |
| Expected Pods | 500 per workload, 5,000 expected nodes overall, groups above 10 (1 above 150 expected Pods) |
| Zoom | 0.2 to 1.8 |
| Helm render | 10 s helper deadline (the page waits up to 15 s), 8 MiB output |
| Cluster snapshot | 500 resources, 15 s timeout, 8 MiB source |
| Kubeconfig | 1 MiB |
| Manual token | 4096 characters |
| Watch | 1024 events, 9 MiB per connection, 1 MiB per event |
| Telemetry | 8 s timeout, 1 MiB response |
| AI | 8 drift entries, 64 KiB context, 2048-byte question, 35 s |
| Schemas | 27 kinds; custom resources report `schema unavailable` |
| Not supported | Remote Helm and Kustomize content, Secret reading, cluster writes |
