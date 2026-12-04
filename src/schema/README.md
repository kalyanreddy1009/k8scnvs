# Bundled Kubernetes schemas

KubeCanvas validates Pod, Service, and Deployment with real standalone-strict Kubernetes JSON schemas. These are the kinds with semantic graph support in the current milestone. Other resources, including Knative Services and unknown custom resources, return informational `schema unavailable` diagnostics and remain editable.

- **Kubernetes version:** v1.34.12.
- **Upstream:** `yannh/kubernetes-json-schema`.
- **Immutable commit:** `e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1`.
- **Source directory:** `v1.34.12-standalone-strict`.
- **Files:** `pod-v1.json`, `service-v1.json`, `deployment-apps-v1.json`.
- **Licence:** Apache-2.0; the upstream licence is preserved in `schemas/UPSTREAM-LICENSE.txt`.
- **Runtime behavior:** Ajv and each schema are lazy-loaded from local build chunks. No schema URL is fetched at runtime.

Upstream base URL for these exact files:

```text
https://raw.githubusercontent.com/yannh/kubernetes-json-schema/e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1/v1.34.12-standalone-strict/
```

Validation uses source locations and schema paths but never serializes resource values into diagnostics. Formatting uses the existing YAML parser and remains available for unknown resources. Bundle measurements are recorded in `docs/DEPENDENCIES.md` and `docs/m2-task6.json`.
