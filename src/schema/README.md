# Bundled Kubernetes schemas

k8scnvs validates the built-in section 8 kinds with real standalone-strict Kubernetes JSON schemas, including workloads, Service/Ingress/NetworkPolicy/EndpointSlice, configuration, storage, RBAC, scaling/scheduling, Namespace, Node, and RuntimeClass. Gateway API resources, CustomResourceDefinitions, Knative Services, and unknown custom resources return informational `schema unavailable` diagnostics and remain editable. CRD has no standalone-strict schema in this upstream package, so no substitute is invented.

- **Kubernetes version:** v1.34.12.
- **Upstream:** `yannh/kubernetes-json-schema`.
- **Immutable commit:** `e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1`.
- **Source directory:** `v1.34.12-standalone-strict`.
- **Files:** `pod-v1.json`, `service-v1.json`, `deployment-apps-v1.json`.
- **Licence:** Apache-2.0; the upstream licence is preserved in `schemas/UPSTREAM-LICENSE.txt`.
- **Runtime behavior:** Validators are precompiled with Ajv standalone code generation (`npm run schemas:compile`, output in `compiled/`, staleness checked by `scripts/compile-schemas.test.mjs`), so no `new Function` or CSP `unsafe-eval` is needed. Each validator and schema is lazy-loaded from local build chunks. No schema URL is fetched at runtime.

Upstream base URL for these exact files:

```text
https://raw.githubusercontent.com/yannh/kubernetes-json-schema/e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1/v1.34.12-standalone-strict/
```

Validation uses source locations and schema paths but never serializes resource values into diagnostics. Formatting uses the existing YAML parser and remains available for unknown resources. Bundle measurements are recorded in `docs/DEPENDENCIES.md` and `docs/m2-task6.json`.
