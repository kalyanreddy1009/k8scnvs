# Dependencies

This page records why each runtime and build dependency is used. Any new runtime dependency needs a stated reason and a measured bundle cost first.

## Browser runtime

| Package | Version | Licence | Why it is used |
| --- | --- | --- | --- |
| `react`, `react-dom` | 19.x | MIT | User interface. |
| `@xyflow/react` | 13.x | MIT | Interactive graph rendering (React Flow). |
| `elkjs` | 0.12.x | EPL-2.0 OR GPL-3.0-or-later | Directed layout, run in a worker. |
| `monaco-editor`, `@monaco-editor/react` | 0.58.x, 4.7.x | MIT | YAML editor. Loaded lazily. |
| `yaml` | 2.9.x | ISC | YAML parsing with source positions. |
| `ajv` | 8.20.x | MIT | JSON Schema validation for bundled Kubernetes schemas. Loaded lazily. |
| `fflate` | 0.8.x | MIT | Streaming ZIP and tar reading with actual-size limits. Loaded lazily with the archive importer. |
| `zustand` | 5.x | MIT | Workspace state store. |
| `lucide-react` | 1.x | ISC | Icons. |
| `@fontsource-variable/geist`, `@fontsource-variable/jetbrains-mono` | 5.x | OFL-1.1 | Local fonts, so no runtime CDN is used. |

Cost checks: the initial JavaScript entry is measured by `npm run test:bundle` against a 350,000-byte gzip budget. The schema, archive, Monaco and Helm Explorer code are lazy chunks outside that budget. The same check keeps the analysis worker under 500,000 bytes, so the Kubernetes schemas stay out of it.

`dompurify` is pinned to 3.5.1 through the npm `overrides` field because the Monaco dependency carried advisories in an older release. `npm audit --omit=dev` reports no production advisories with this pin.

## Schemas

The Pod, Service, Deployment and other bundled schemas are Kubernetes v1.34.12 standalone-strict schemas from `yannh/kubernetes-json-schema`, pinned to commit `e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1`. The Apache-2.0 licence is kept at `src/schema/schemas/UPSTREAM-LICENSE.txt`. Each schema is a separate lazy chunk. No schema is downloaded at runtime.

## Rendering helper (Go)

The helper uses no web framework. It never runs Helm, Kustomize, kubectl or a shell to render.

| Module | Version | Licence | Why it is needed |
| --- | --- | --- | --- |
| `helm.sh/helm/v3` | v3.20.0 | Apache-2.0 | Chart loading, values merging, capabilities and template rendering. |
| `sigs.k8s.io/kustomize/api` | v0.21.3 | Apache-2.0 | Bases, overlays, patches, generators and transformations. |
| `sigs.k8s.io/kustomize/kyaml` | v0.21.3 | Apache-2.0 | Kustomize YAML filesystem and output support. |
| `sigs.k8s.io/yaml` | v1.6.0 | Apache-2.0 | Kubernetes YAML decoding and Secret redaction. |
| `golang.org/x/sys` | v0.48.0 | BSD-3-Clause | Windows DACL, reparse-point and Job Object controls. |

`k8s.io/kube-openapi` is aligned to `v0.0.0-20250910181357-589584f1c912` (Apache-2.0). Without this, the newer Kustomize commit conflicts with the Kubernetes modules that Helm uses. The Helm and Kustomize versions are unchanged.

The full inventory of direct and transitive modules, with versions, licences and reasons, is in [GO_DEPENDENCIES.md](GO_DEPENDENCIES.md). It is reproducible with `node scripts/go-dependencies.mjs --output docs/GO_DEPENDENCIES.md`, and its licence check runs with `--self-check`.

## Cluster helper (Go)

| Module | Version | Why it is needed |
| --- | --- | --- |
| `k8s.io/client-go` and related Kubernetes modules | see `helper/go.mod` | Discovery, paged List, and Watch against the API server. |
| `github.com/prometheus/client_golang` | v1.24.0 | Prometheus instrumentation in tests. |
| `go.opentelemetry.io/otel` family | v1.44.0 | OTLP metric export in tests. |
| `golang.org/x/text` | v0.40.0 | Unicode normalisation for AI payload checks. |

## Development and test tools

These are not used by the browser or the helpers at runtime.

| Tool | Pinned version | Used for |
| --- | --- | --- |
| Go | 1.27.4 | Building and testing the helpers. |
| Helm CLI | 3.20.0 | Oracle for Helm SDK test fixtures. The helper never runs it. |
| Kustomize CLI | 5.8.3 | Oracle for Kustomize SDK test fixtures. The helper never runs it. |
| kubectl | 1.37.3 | Compatibility checks only. The app never uses it to reach a cluster. |
| setup-envtest | v0.25.3 | Downloads the envtest control plane (kube-apiserver and etcd 1.37.0), with SHA-512 verification. |
| Prometheus | 3.16.0 | Real query backend for telemetry tests. |
| OpenTelemetry Collector | 0.166.0 | Receives OTLP metrics and exposes a Prometheus exporter for telemetry tests. |
| kind | 0.33.0 | Real-cluster checks (`npm run test:kind`). Node image `kindest/node:v1.37.0` is pinned by digest. |

Test binaries are downloaded into the ignored `tools/test/` directory. `node scripts/install-test-tools.mjs` verifies their published SHA-256 hashes before extracting them. Its `--offline` option re-checks files already present. Docker Desktop is needed only for the kind checks.
