# Supported resources

## Support means two different things

k8scnvs currently accepts multi-file, multi-document Kubernetes-style YAML and gives every valid resource a declared graph node in the active variant. **Generic normalization/rendering is not semantic support.** Only the explicit behaviors below and the kind-registry modules are implemented. Bundled v1.34.12 schema coverage is kind-specific and lazy; CRDs, Gateway resources, Knative resources, and unknown custom resources return informational `schema unavailable` and remain editable.

All parsed resources retain identity, source location, labels, annotations, `spec`, and normalized source `raw`. Namespaced resources default to the `default` namespace when no namespace is supplied; the core's known cluster-scoped kinds use an empty namespace. Input is limited to 1 MiB and 200 YAML documents.

## Resource matrix

| Kind/input | Generic normalization and declared rendering | Implemented semantic behavior | Explicit limits |
| --- | --- | --- | --- |
| `apps/v1` **Deployment** | Yes | Creates one expected ReplicaSet and expected Pods from `spec.replicas` and the pod template. Missing or null replicas defaults to 1. Hierarchy edges are `inferred`. Selectors require matchLabels and/or all four matchExpressions operators and must match the template. Bundled v1.34.12 strict-schema validation and completion are available. | No rollout, controller status, observed ReplicaSets/Pods, or health. Replicas must be a nonnegative finite integer. More than 10 expected Pods becomes an ordered expandable `PodGroup`. |
| `v1` **Service** | Yes | A nonempty string selector creates one `selector` edge to every matching declared or expected Pod in the same namespace, including across files. Every selector key/value must match; extra Pod labels are allowed. Each edge retains the selector as `matchedLabels`. Selectorless and ExternalName Services receive factual EndpointSlice/CNAME explanations. Scaled-to-zero workloads are distinguished from wrong selectors. Numeric and named targetPort values are validated; unresolved resolution is a warning, not a false observed failure. Bundled v1.34.12 strict-schema validation and completion are available. | Never creates a Service-to-Deployment selector edge. No Endpoints/EndpointSlices, DNS, routing, or live service state. No match creates a warning unless the workload is scaled to zero or the Service is intentionally selectorless. |
| `v1` **Pod** | Yes | Declared Pods expose declared container names, images, and numeric container ports, and participate in Service selector matching. Expected Pods copy the Deployment pod-template labels and containers and remain ordered 1..N. Bundled v1.34.12 strict-schema validation and completion are available. | Expected Pods are created only from Deployments. Large replica sets render as one expandable `PodGroup`. No scheduling, readiness, running state, or init-container semantics. |
| **ReplicaSet** | Yes, when explicitly declared | An expected ReplicaSet is synthesized only as part of Deployment expansion. | A declared ReplicaSet receives no owner, replication, or Pod-expansion semantics. |
| `v1` **List / SecretList** | Yes | `items` are expanded into independently normalized resources with document and item source locations. List-level `metadata.name` is not required. | Invalid items are isolated by document; no list-level runtime state is inferred. |
| `serving.knative.dev/v1` **Service** | Generic declared node | No core `v1` Service selector, warning, or targetPort behavior is borrowed by kind name alone. | No Knative-specific semantics. |
| `metadata.generateName` | Yes | Accepted instead of `metadata.name`; identity contains an explicit placeholder marker and a document/item suffix for uniqueness. | No fabricated API-server suffix or observed identity. |
| `v1` **Secret** | Yes | Generic declared node plus redaction of `data` and `stringData` at the graph/inspector raw-model boundary. Nested List Secrets, last-applied configuration, other manifest-bearing annotations, and parser error details are also sanitized. | No Kubernetes Secret validation or secure storage. See the security note below. |
| `apps/v1` **StatefulSet**, **DaemonSet**, **ReplicaSet** (declared), `batch/v1` **Job** and **CronJob** | Yes | Pod template references: ConfigMaps and Secrets used as volumes (including projected volumes), `env` `valueFrom`, `envFrom`, and image pull secrets; PersistentVolumeClaims; and ServiceAccounts. A StatefulSet `serviceName` links to its Service when that Service exists. A CronJob reads its `spec.jobTemplate`. | A missing target gets a warning unless the reference is marked `optional`. No scheduling, rollout or controller-status claims. |
| Other recognized built-in kinds, including ConfigMap, Ingress, and Namespace | Yes | None beyond generic identity/category display and the general rules above. Schema service reports `schema unavailable`. | Do not infer workload expansion, networking, storage, RBAC, or configuration relationships from category coloring. |
| Unknown kinds and custom resources | Yes, when `apiVersion`, `kind`, and `metadata.name` are valid | Generic declared node with `unknown` category; raw structure remains inspectable and `schema unavailable` is informational. | No CRD discovery, schema download, custom schema validation, or custom semantic relationships. |

## Scope and API identity

Scope is determined by API group + kind. The cluster-scoped map includes Namespace, Node, PersistentVolume, StorageClass, VolumeAttachment, CSIDriver, CSINode, ClusterRole, ClusterRoleBinding, CustomResourceDefinition, PriorityClass, RuntimeClass, IngressClass, GatewayClass, APIService, and webhook configurations. Known namespaced resources may default to `default`; unknown custom resources instead use `scope: unknown` and never receive an assumed scope. Same-kind resources in another API group do not inherit scope or semantic rules.

Resource identity is API group + kind + namespace + name, excluding API version and path. Duplicates in one variant produce located diagnostics naming both declarations, including across files and versions. Path and document remain source metadata only. Different variants may contain the same identity.

## Deployment expansion and caps

For each valid Deployment:

1. Create one expected ReplicaSet and a Deployment → ReplicaSet `inferred` edge.
2. Render at most 100 expected Pods per Deployment and at most 500 expected nodes globally, including group members.
3. Preserve the declared replica count on the Deployment and expected ReplicaSet even when rendering is capped.
4. With more than 10 expected Pods, create one ordered expandable `PodGroup`; the group and its selector relationships represent real expected members, not a fabricated workload.
5. Emit a warning when per-Deployment or global limits omit expected resources.
6. With zero replicas, retain the expected ReplicaSet but create no expected Pods; a matching Service reports that the workload is scaled to 0 rather than claiming a wrong selector.

These are static, expected objects derived from source—not observed cluster resources.

## Selector semantics

The exported `matchesLabels(selector, labels)` helper implements subset matching. `matchesLabelSelector` additionally supports In, NotIn, Exists, and DoesNotExist, with all requirements ANDed and NotIn accepting an absent key. Service graph construction requires a **nonempty** selector and identical Service/Pod namespaces. A mismatch removes selector relationships on the next valid analysis while leaving the expected controller hierarchy intact. Selectorless and ExternalName Services are explained separately, and targetPort validation never turns `containerPort` into proof of process availability. Neither matching nor mismatching proves that endpoints or traffic exist.

## Secret handling

`redactResource` deep-clones raw objects. For `kind: Secret`, every own value under top-level `data` and `stringData` is replaced with `••••••`. If either field is a scalar, array, or null instead of a mapping, the entire field is replaced fail-closed. Prototype-free record clones prevent the tested hostile `__proto__` inherited-plaintext bypass. Graph construction uses the redacted clone for Secret `ResourceNode.raw`, and the inspector redacts again before rendering YAML.

Normalized `AnalysisResult.resources[].raw` deliberately retains the source value for fidelity. The source editor and downloaded YAML can therefore contain user-supplied Secret values. Redaction covers the documented graph/inspector path; it is not encryption, access control, a general-purpose secret scanner, or secure credential storage.

Secret persistence is separately default-deny. Direct, List-nested, embedded-annotation, and unparseable suspect Secrets are not stored unless the user explicitly opts in for that project. The file and project remain **Not saved**, leave-page warnings remain, and other files still save. Revoking opt-in deletes stored Secret source across variants. IndexedDB opt-in is not encrypted credential storage.

## Helm and Kustomize rendered inputs

Local Helm charts and Kustomize configurations are not new Kubernetes kinds. The optional helper renders them with official SDKs, redacts Secrets, and sends the resulting documents through the same normalization, relationship, graph, schema, inspector, persistence, and export boundaries as hand-written YAML. Rendered resources remain declared/expected configuration and receive tool provenance in the explorer, never observed-state provenance.

Supported Helm inputs include Chart.yaml, templates and helpers, base values, ordered custom values overrides, release name, namespace, Kubernetes version, API capabilities, and local vendored dependencies (unpacked or packed). Supported Kustomize inputs include project-internal bases/overlays, patches, ConfigMap/Secret generators, namespace/common-label and image transformations. Remote chart dependencies and remote Kustomize bases/resources are **not downloaded**; missing remote content fails explicitly and vendored content produces a no-network warning.

Folder, ZIP, tar, and tar-gzip ingestion preserves templates, `.env` and extensionless text. Limits are 10 MiB compressed input, 200 logical entries, 1 MiB/file, 8 MiB actual source, 200:1 compression ratio, 16 MiB inflated tar stream, and four packed-dependency levels. Browser and helper both redact rendered Secret `data`/`stringData`; original values/source editors retain their documented raw-source risk. Rendered YAML aliases and merge keys are rejected with `INVALID_RENDERED_OUTPUT` instead of being partially supported. No plugin, post-renderer, repository update, cluster lookup, exec function, or live cluster call is enabled.

## Not implemented

- Schema validation/completion for CRDs, Gateway resources, Knative, and unknown custom resources; admission checks or cluster-version negotiation.
- Semantic relationships beyond the implemented kind-registry behavior.
- Cluster writes, Secret-resource reads, arbitrary proxy/exec/log routes, rollout-health claims, Kiali/Istio providers, and unmeasured traffic. The separate helper supports only its documented read-only GVR allowlist, real Prometheus/OpenTelemetry series, and measured Service traffic overlays; live GKE/EKS and AI remain unverified.
