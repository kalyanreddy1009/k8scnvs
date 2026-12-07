# Runtime dependency decisions

Only dependencies explicitly approved for M2 may be added. Any further runtime dependency requires user approval.

## fflate — added in task 5

- **Installed:** `fflate@0.8.3`.
- **Licence:** MIT, verified in `node_modules/fflate/LICENSE` (copyright 2026 Arjun Barrett).
- **Purpose:** streaming ZIP decompression with actual output, ratio, path, and entry limits. Archive-declared sizes are not used for enforcement.
- **Measured production cost:** `dist/assets/archives-N0GOlbXV.js`, **9,936 raw bytes / 4,471 gzip bytes**, using zlib gzip level 9. The chunk also contains KubeCanvas ingestion validation, so this is the complete lazy ingestion cost rather than a claim about fflate alone.
- **Initial-entry impact:** the archive chunk has `initial: false`; it is loaded only for folder/ZIP import. Initial entry JavaScript at this measurement was 6,306,795 raw bytes / 1,708,745 gzip bytes, compared with the pre-M2 baseline of 6,280,893 / 1,702,160. This entry difference includes earlier M2 features and is not attributed to fflate.
- **Evidence:** `docs/m2-task5.json`, generated after `npm run build -- --logLevel error` with `node scripts/measure-m2.mjs --output docs/m2-task5.json`.

## ajv — added in task 6

- **Installed:** `ajv@8.20.0`.
- **Licence:** MIT, from the approved package metadata and bundled package licence.
- **Purpose:** actual JSON-schema validation for bundled Kubernetes resources; no runtime schema downloads.
- **Measured production cost:** `dist/assets/schema-N6t3V0kl.js`, **123,125 raw bytes / 36,945 gzip bytes**, containing Ajv and KubeCanvas schema integration. It is `initial: false` and loads only for schema validation/completion.
- **Bundled schema chunks:** Deployment **332,631 raw / 50,283 gzip bytes**; Pod **367,247 / 54,185**; Service **33,873 / 9,157**. Each is `initial: false` and loads only for its resource kind. Total task 6 lazy cost is **856,876 raw / 150,570 gzip bytes**.
- **Schema provenance:** Kubernetes v1.34.12 standalone-strict schemas from `yannh/kubernetes-json-schema`, pinned to commit `e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1`; Apache-2.0 licence included at `src/schema/schemas/UPSTREAM-LICENSE.txt`.
- **Evidence:** `docs/m2-task6.json` and `src/schema/README.md`.

## M3 schema and registry expansion

- **New runtime dependencies:** none.
- **Coverage:** added separate kind modules for section 8 workloads, networking, configuration, storage, security/identity, scaling/scheduling, and infrastructure. CRDs, Gateway API resources, and custom resources explicitly remain `schema unavailable`; no substitute schema was invented.
- **Initial production entry:** 685,890 raw / **215,069 gzip bytes**, still under the unchanged 350,000-byte limit.
- **All emitted JavaScript:** **3,064,183 gzip bytes**. Every schema remains lazy and is loaded only when its kind is used.
- **Per-kind evidence:** `docs/m3-task1.json` records the filename, raw bytes, gzip bytes, and `initial: false` status for every new schema chunk.
- **Registry tests:** 194 unit/component tests pass, including required-kind contracts, group+kind isolation, real expanded schema fixtures, and the existing M1/M2 suite.

## M3 views, inspector, exports, and rendering

- **New runtime dependencies:** none. Seven views use the existing graph and React Flow; applicable inspector tabs use the existing registry and YAML serializer.
- SVG uses native string/XML escaping, PNG and single-page PDF use native browser Image/canvas/Blob APIs, and PDF object assembly is local code. No export, rasterization, or PDF package was added. Diagram and raster modules are lazy chunks.
- Production measurement after all M3 implementation recorded an initial entry of **221,334 gzip bytes**, under the unchanged 350,000-byte limit. Exact raw/gzip asset evidence is in `docs/m3-performance-after.json`; rendering evidence is in `docs/M3_PERFORMANCE.md`.

## M4 learning and simulation

- **New runtime dependencies or system tools:** none. The 27-lesson catalog, pure simulations, progress storage, and learning export use the existing core and native browser APIs.
- Lab components and Monaco remain lazy: the final build emitted `LearningLab` at 9.40 kB raw / 3.34 kB gzip and `SimulationLab` at 4.41 kB raw / 1.67 kB gzip. Catalog data shared with the export menu is included in the initial-entry measurement rather than hidden from the budget.
- Final initial production entry: **243,828 gzip bytes**, under the unchanged 350,000-byte limit. Analysis/main-thread evidence is in `docs/M4_PERFORMANCE.md`.

## M5 official system toolchain

Installed with `winget install --id <ID> --exact --version <version>` using only the approved official publisher IDs. These tools are development/test tools; the browser has no runtime dependency on them.

| Tool | Pinned version | Licence | Official source | Why it is needed |
| --- | --- | --- | --- | --- |
| Go (`GoLang.Go`) | 1.27.4 | BSD-3-Clause | `https://go.dev/dl/go1.27.4.windows-amd64.msi`, hash verified by winget | Builds and tests the optional loopback helper and Windows isolation controls. |
| Helm (`Helm.Helm`) | 3.20.0 | Apache-2.0 | `https://get.helm.sh/helm-v3.20.0-windows-amd64.zip`, hash verified by winget | Official CLI oracle for Helm SDK fixtures; never executed by the helper or browser. Helm 3 is pinned deliberately instead of the currently offered Helm 4 because the approved SDK is `helm.sh/helm/v3`. |
| Kustomize (`Kubernetes.kustomize`) | 5.8.3 | Apache-2.0 | `https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize/v5.8.3/kustomize_v5.8.3_windows_amd64.zip`, hash verified by winget | Official CLI oracle for Kustomize SDK overlay fixtures; never executed by the helper or browser. |
| kubectl (`Kubernetes.kubectl`) | 1.37.3 | Apache-2.0 | `https://dl.k8s.io/release/v1.37.3/bin/windows/amd64/kubectl.exe`, hash verified by winget | Independent official Kubernetes client for compatibility/output cross-checks only; M5 enables no cluster access. Its embedded Kustomize is v5.8.1, so the pinned v5.8.3 CLI/API is the rendering oracle. |

Verification observed: `go version go1.27.4 windows/amd64`, `helm v3.20.0+gb2e4314`, `kustomize v5.8.3`, and `kubectl Client Version: v1.37.3`. Docker and kind were not installed.

## M5 Go modules

The helper uses no web framework and never executes Helm, Kustomize, kubectl, or a shell for rendering. M5 added five direct modules, pinned in `helper/go.mod`:

| Module | Version | Licence | Why it is needed |
| --- | --- | --- | --- |
| `helm.sh/helm/v3` | v3.20.0 | Apache-2.0 | Actual Helm chart loading, values merging, capabilities and template rendering. |
| `sigs.k8s.io/kustomize/api` | v0.21.3 | Apache-2.0 | Actual Kustomize bases, overlays, patches, generators and transformations. |
| `sigs.k8s.io/kustomize/kyaml` | v0.21.3 | Apache-2.0 | Official Kustomize YAML filesystem and resource output/redaction support. |
| `sigs.k8s.io/yaml` | v1.6.0 | Apache-2.0 | Kubernetes YAML decoding and rendered Secret redaction. |
| `golang.org/x/sys` | v0.48.0 | BSD-3-Clause | Native Windows DACL, reparse-point and Job Object controls. |

`docs/M5_GO_DEPENDENCIES.md` records **all 136 declared direct and transitive modules** with pinned versions, licences and reasons. The inventory is reproducible with `node scripts/go-dependencies.mjs --output docs/M5_GO_DEPENDENCIES.md`; its licence classifier also has a `--self-check` gate. No licence was left unknown.

One indirect replacement aligns `k8s.io/kube-openapi` to `v0.0.0-20250910181357-589584f1c912` (Apache-2.0): Kustomize's newer commit otherwise causes structured-merge-diff v6/v7 API conflicts with Helm's Kubernetes modules. The required Helm/Kustomize versions remain unchanged.

## M6 system tools and test control planes

| Tool | Pinned version | Licence | Official source and verification | Purpose |
| --- | --- | --- | --- | --- |
| setup-envtest | v0.25.3 | Apache-2.0 | `sigs.k8s.io/controller-runtime/tools/setup-envtest@v0.25.3`, installed with `go install` | Downloads and selects the exact envtest control plane; used only for tests. |
| envtest `kube-apiserver` / `kubectl` | v1.37.0 | Apache-2.0 | `envtest-v1.37.0-windows-amd64.tar.gz`; SHA-512 `e1ec38e950bc442a90f94e5002ef06c833d6434292ec76cc15e6972c0f417017d6282984f578f5b531b7e5e01d28c4b9d02f96c2400238346168be1c99428827` | Main real API-server test bed for discovery, RBAC, paging, watch/reconnect and cleanup. |
| envtest `etcd` | v3.7.0 | Apache-2.0 | Included in the same verified v1.37.0 envtest bundle | Backing store for the envtest API server. |
| Prometheus server | v3.16.0 | Apache-2.0 | `prometheus-3.16.0.windows-amd64.zip`; SHA-256 `89c03c2f24400fb58668440b6d7226f68564acda27d657e77acfbda42be32cb3` | Real local scrape/query backend; no fabricated series. |
| OpenTelemetry Collector (`otelcol`) | v0.166.0 | Apache-2.0 | `otelcol_0.166.0_windows_amd64.tar.gz`; SHA-256 `20462a8d1dc069c5e2727c71ba0fe03370a63edb16f66c4de405696241f6c37c` | Receives real OTLP metrics/traces and exposes the Prometheus exporter. |
| Docker Desktop | 4.101.0 | Proprietary, Docker Subscription Service Agreement | `Docker.DockerDesktop` winget; installer SHA-256 `a0b3689ecab384bd17db0d34c1ae4c9ff84e3923a309473d42e1d4c7b930a492` | Required only for final kind workload checks. Installation failed with exit `2316632070` because the installer requested an administrator/UAC prompt; it was not bypassed. |
| kind | 0.33.0 | Apache-2.0 | `Kubernetes.kind` winget; SHA-256 `4b22adaa135368c5a465d56bbd8e520cbea87272a06ca00b6078e7b81515c9fc` | Real workload/owner/EndpointSlice checks if Docker is available. Installed successfully. |

Envtest assets are at `%LOCALAPPDATA%\kubebuilder-envtest\k8s\1.37.0-windows-amd64`. The download logged a non-fatal archive-removal error on Windows, but the published SHA-512 was independently recomputed and matched, and `setup-envtest use -i` resolves the extracted directory. Telemetry binaries are under ignored `tools/m6/`; `node scripts/install-m6-tools.mjs --offline` verifies the downloaded archives before extraction. No telemetry service is started by default.

### M6 Go modules

| Module | Version | Purpose |
| --- | --- | --- |
| `github.com/prometheus/client_golang` | v1.24.0 | Real Prometheus test instrumentation. |
| `go.opentelemetry.io/otel` | v1.44.0 | OpenTelemetry API for real OTLP fixture export. |
| `go.opentelemetry.io/otel/metric` | v1.44.0 | OpenTelemetry metric instruments for real OTLP fixture export. |
| `go.opentelemetry.io/otel/sdk/metric` | v1.44.0 | OpenTelemetry metric SDK and reader for real OTLP fixture export. |
| `go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp` | v1.44.0 | OTLP/HTTP metric exporter for real OTLP fixture export. |
| `golang.org/x/text` | v0.40.0 | Direct NFKC and format-sensitive normalization for AI payload trust boundaries. |

## DOMPurify security override — M5 final

- **Installed through the existing Monaco dependency:** `dompurify@3.5.1`, Apache-2.0, using the root npm `overrides` field. Monaco remains `monaco-editor@0.58.0`; no direct dependency was added and the suggested breaking Monaco downgrade was not used.
- **Reason:** Monaco pins 3.4.17, which the final audit reported with one moderate and one high SAFE_FOR_TEMPLATES advisory. Version 3.5.1 is the patched compatible transitive release.
- **Verification:** `npm ls dompurify monaco-editor` shows 3.5.1 `overridden`; `npm audit --omit=dev` reports **0 vulnerabilities**. All 409 unit tests, typecheck/lint/build, and both real-Monaco schema workflows pass. Initial entry remains **244,716 gzip bytes**. KubeCanvas does not render Secret or manifest content as HTML.
