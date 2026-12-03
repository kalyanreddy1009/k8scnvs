# Supported resources

## Support means two different things

KubeCanvas currently accepts multi-document Kubernetes-style YAML and gives every valid resource a declared graph node. **Generic normalization/rendering is not semantic support.** Only the explicit behaviors below are implemented; unknown fields are not validated against the Kubernetes API schema.

All parsed resources retain identity, source location, labels, annotations, `spec`, and normalized source `raw`. Namespaced resources default to the `default` namespace when no namespace is supplied; the core's known cluster-scoped kinds use an empty namespace. Input is limited to 1 MiB and 200 YAML documents.

## Resource matrix

| Kind/input | Generic normalization and declared rendering | Implemented semantic behavior | Explicit limits |
| --- | --- | --- | --- |
| `apps/v1` **Deployment** | Yes | Creates one expected ReplicaSet and expected Pods from `spec.replicas` and the pod template. Missing replicas defaults to 1. Hierarchy edges are `inferred`. | No rollout, controller status, observed ReplicaSets/Pods, or health. Replicas must be a nonnegative finite integer. No Deployment-specific schema validation beyond these rules. |
| `v1` **Service** | Yes | A nonempty string selector creates one `selector` edge to every matching declared or expected Pod in the same namespace. Every selector key/value must match; extra Pod labels are allowed. Each edge retains the selector as `matchedLabels`. No match, including an empty selector, creates a warning and no selector edges. | Never creates a Service-to-Deployment selector edge. No Endpoints/EndpointSlices, DNS, routing, traffic, ports validation, or live service state. |
| `v1` **Pod** | Yes | Declared Pods expose declared container names, images, and numeric container ports, and participate in Service selector matching. Expected Pods copy the Deployment pod-template labels and containers. | Expected Pods are created only from Deployments. No scheduling, readiness, running state, init-container semantics, or full Pod validation. |
| **ReplicaSet** | Yes, when explicitly declared | An expected ReplicaSet is synthesized only as part of Deployment expansion. | A declared ReplicaSet receives no owner, replication, or Pod-expansion semantics. |
| `v1` **Secret** | Yes | Generic declared node plus redaction of `data` and `stringData` at the graph/inspector raw-model boundary. | No Kubernetes Secret validation or secure storage. See the security note below. |
| Other recognized built-in kinds, including ConfigMap, StatefulSet, DaemonSet, Job, Ingress, and Namespace | Yes | None beyond generic identity/category display and the general rules above. | Do not infer workload expansion, networking, storage, RBAC, or configuration relationships from category coloring. |
| Unknown kinds and custom resources | Yes, when `apiVersion`, `kind`, and `metadata.name` are valid | Generic declared node with `unknown` category; raw structure remains inspectable. | No CRD discovery or custom semantic relationships. |

## Deployment expansion and caps

For each valid Deployment:

1. Create one expected ReplicaSet and a Deployment → ReplicaSet `inferred` edge.
2. Render `min(spec.replicas, 100)` expected Pods, each with a ReplicaSet → Pod `inferred` edge.
3. Preserve the declared replica count on the Deployment and expected ReplicaSet even when rendering is capped.
4. Emit a warning when replicas exceed 100 and additional expected Pods are omitted.
5. With zero replicas, retain the expected ReplicaSet but create no expected Pods; a Service therefore may warn that it matched no Pods.

These are static, expected objects derived from source—not observed cluster resources.

## Selector semantics

The exported `matchesLabels(selector, labels)` helper implements subset matching. Service graph construction additionally requires a **nonempty** selector and identical Service/Pod namespaces. A mismatch removes selector relationships on the next valid analysis while leaving the expected controller hierarchy intact. Neither matching nor mismatching proves that endpoints or traffic exist.

## Secret handling

`redactResource` deep-clones raw objects. For `kind: Secret`, every own value under top-level `data` and `stringData` is replaced with `••••••`. If either field is a scalar, array, or null instead of a mapping, the entire field is replaced fail-closed. Prototype-free record clones prevent the tested hostile `__proto__` inherited-plaintext bypass. Graph construction uses the redacted clone for Secret `ResourceNode.raw`, and the inspector redacts again before rendering YAML.

Normalized `AnalysisResult.resources[].raw` deliberately retains the source value for fidelity. The source editor and downloaded YAML can therefore contain user-supplied Secret values. Redaction covers the documented graph/inspector path; it is not encryption, access control, a general-purpose secret scanner, or secure credential storage.

## Not implemented

- Full Kubernetes OpenAPI/schema validation, schema autocomplete, admission checks, or cluster-version negotiation.
- Semantic relationships for kinds other than the Deployment/Service/Pod behavior listed above.
- Helm charts, Kustomize overlays, kubeconfig, live cluster input, or any optional Go helper.
- Observed status, metrics, logs, events, endpoints, rollout health, or traffic.
