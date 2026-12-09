# Cluster credentials

Cluster access is opt-in and read-only. Use a dedicated identity with only the discovery and resource permissions you need. Never grant Secret read/write access for KubeCanvas.

## Shared safety rules

- Credentials stay in memory. They are not written to projects, IndexedDB, localStorage, exports, AI/telemetry payloads, URLs, or credential-bearing Playwright traces.
- The file path, kubeconfig contents, token, client key, and CA private material must not appear in logs or screenshots. A CA certificate is public trust material; a private key is not a CA and is rejected by the manual form.
- Disconnect clears the in-memory kubeconfig, manual token/CA/server fields, observed state, and related panels. Closing the helper closes its watches and per-start session.
- Exec and AuthProvider entries are rejected by default. Any separately implemented M7 GKE/EKS exception is opt-in, exact-command confirmed, and fixture-verified only; real GKE/EKS remain **NOT VERIFIED**.

## Opt-in GKE/EKS exec plugins

Exec remains rejected during ordinary context listing. A rejected file can proceed only through the separate **prepare** operation, which returns context names and sanitized command plans without executing anything. Before the first snapshot for a context, the UI shows its provider, normalized Kubernetes API server URL, exact resolved binary, and every argument. Confirmation explicitly states that the generated bearer token will be sent only to that server; the helper compares the same normalized destination before installing its token transport. Confirmation is per context; a new file, disconnect, or changed/mismatched plan clears it.

Real GKE/EKS and installed-provider behavior remain **NOT VERIFIED**. The accepted proof uses local fake plugins and fixture DTOs, not live cloud authentication.

### GKE: Application Default Credentials only

The only accepted GKE exec entry is the bare command name `gke-gcloud-auth-plugin` with exactly one argument:

```yaml
exec:
  apiVersion: client.authentication.k8s.io/v1beta1
  command: gke-gcloud-auth-plugin
  args:
    - --use_application_default_credentials
  interactiveMode: IfAvailable
```

Use the cluster/server/CA and context fields from the deliberately selected cluster. Omit `installHint`, `env`, `provideClusterInfo`, and `config`; `interactiveMode: Always` is rejected. Many gcloud-generated files contain those fields or use bare/no-argument mode, so they require a deliberate sanitized copy rather than transparent acceptance.

The bare/no-argument provider is intentionally rejected: current upstream behavior can invoke a second-stage `gcloud` and persist a token cache under the user's kube directory. The allowed ADC provider does not use that cache or second-stage command. KubeCanvas also gives the GKE process an empty PATH as defense in depth. Tokens are parsed into helper memory only and refreshed before expiry.

For Workload Identity Federation, set `GOOGLE_APPLICATION_CREDENTIALS` and required `CLOUDSDK_*` values directly in the trusted helper process environment. Do not put environment entries in the kubeconfig. Prefer an external-account/WIF credential configuration over a long-lived service-account key.

### EKS: fixed `aws eks get-token` shape

Accepted arguments start with:

```text
eks get-token --cluster-name <validated-name>
```

Only unique optional `--region <region>`, `--role-arn <validated-iam-role-arn>`, and `--output json` pairs follow. Other commands, commands with user/relative/absolute paths, extra flags, profiles, endpoint overrides, debug/output modes, or interactive/certificate responses are rejected. AWS WIF/environment configuration such as `AWS_ROLE_ARN`, `AWS_WEB_IDENTITY_TOKEN_FILE`, region, and credential process settings is inherited only from the trusted process environment.

### Resolution and process boundary

Windows accepts only the regular, non-reparse-point binaries at:

- `C:\Program Files (x86)\Google\Cloud SDK\google-cloud-sdk\bin\gke-gcloud-auth-plugin.exe`
- `C:\Program Files\Google\Cloud SDK\google-cloud-sdk\bin\gke-gcloud-auth-plugin.exe`
- `C:\Program Files\Amazon\AWSCLIV2\aws.exe`

Standard Cloud SDK/AWS paths under `/usr/local`, `/usr/lib`, `/opt`, and `/usr/bin` are allowlisted on POSIX; user paths, current-directory wins, other PATH entries, and symlinks are rejected. On every platform, the fully resolved executable path must equal the approved lexical path, so ancestor symlinks, junctions, and other redirection fail closed. The container image does not include either cloud CLI, so host-side cloud exec requires the native helper and an approved local installation.

Processes use a Windows kill-on-close Job Object or POSIX process group, a 10-second timeout with bounded termination fallback, and 64 KiB stdout/stderr caps. Environment inheritance is limited to `PATH`, `USERPROFILE`/`HOME`, `APPDATA`, `LOCALAPPDATA`, `SystemRoot`, `TEMP`/`TMP`, `CLOUDSDK_*`, `AWS_*`, and `GOOGLE_APPLICATION_CREDENTIALS`; unrelated helper keys and secrets are not inherited. AWS PATH entries must be absolute; GKE PATH is empty.

The response must be token-only `ExecCredential` v1/v1beta1 with required RFC3339 expiry. AWS `spec: {}` and GKE `spec: {"interactive":false}` are accepted; interactive responses, cluster payloads, certificates, unknown/duplicate fields, and malformed JSON fail closed. Tokens never enter DTOs, browser storage, logs, or credential-bearing traces. Client-go's unrestricted ExecProvider is never enabled.

## 1. Create a short-lived ServiceAccount identity

The following example grants a minimal namespaced read set plus discovery. Add other explicit resource rules only when required; do not use `*`, Secret resources, writes, impersonation, or escalation. Save it outside the repository as `kubecanvas-reader-rbac.yaml`:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: kubecanvas-reader
  namespace: default
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: kubecanvas-reader
  namespace: default
rules:
  - apiGroups: [""]
    resources: ["pods", "configmaps", "services"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["apps"]
    resources: ["deployments", "replicasets"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["discovery.k8s.io"]
    resources: ["endpointslices"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: kubecanvas-reader
  namespace: default
subjects:
  - kind: ServiceAccount
    name: kubecanvas-reader
    namespace: default
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: kubecanvas-reader
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: kubecanvas-reader-discovery
rules:
  - nonResourceURLs: ["/api", "/api/*", "/apis", "/apis/*", "/version"]
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: kubecanvas-reader-discovery
subjects:
  - kind: ServiceAccount
    name: kubecanvas-reader
    namespace: default
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: kubecanvas-reader-discovery
```

Apply it with an appropriately authorized administrator identity:

```sh
kubectl apply -f kubecanvas-reader-rbac.yaml
kubectl create token kubecanvas-reader --namespace default --duration=15m
```

`kubectl create token` uses TokenRequest and prints a bearer credential. Run it only in a trusted terminal, avoid terminal recording, and do not paste the output into source control, tickets, chat, logs, or screenshots. Prefer the shortest usable duration; a cluster may cap the requested lifetime. Do not create or reuse a long-lived legacy ServiceAccount-token Secret for normal use.

## 2A. Manual short-lived-token paste

In **Cluster Explorer**, choose **Manual token** and enter:

1. **API server URL**: the selected cluster's absolute HTTPS URL, without userinfo, query, fragment, whitespace, or controls.
2. **CA certificate (PEM)**: one or more PEM `CERTIFICATE` blocks only. Private keys and trailing non-PEM data are rejected.
3. **ServiceAccount token**: the fresh TokenRequest output, at most 4096 characters with no whitespace or controls.
4. **Default namespace (optional)**: a DNS1123 label; empty defaults to `default`.

Select **Connect with token**. The form constructs a virtual kubeconfig in memory and immediately clears the password field after submission. It then uses the ordinary context/snapshot path. The token is never displayed again or persisted. Invalid server, CA, token, or namespace input fails before a helper request.

To inspect the current context's non-secret server and inline CA fields:

```sh
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}'
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.certificate-authority-data}'
```

The second value is base64-encoded CA data. Decode it locally to PEM for the manual form. If the config uses a host `certificate-authority` path instead, read only that CA certificate deliberately; do not paste client certificates or keys. KubeCanvas requires inline CA data in the resulting virtual kubeconfig.

Disconnect when finished. Manual tokens are not refreshed: after expiry, create a new TokenRequest token and reconnect.

## 2B. ServiceAccount-token kubeconfig file

Create a temporary file outside the repository with user-only read/write permissions. Use this structure, replacing only the marked values locally:

```yaml
apiVersion: v1
kind: Config
clusters:
  - name: token
    cluster:
      server: https://YOUR-API-SERVER
      certificate-authority-data: BASE64-CA-PEM
contexts:
  - name: token
    context:
      cluster: token
      user: token
      namespace: default
current-context: token
users:
  - name: token
    user:
      token: SHORT-LIVED-TOKENREQUEST-OUTPUT
```

Use the same server, CA, and TokenRequest values as the manual path. `certificate-authority-data` is the base64 encoding of the CA PEM, not a host path. The file must contain no proxy, impersonation, Exec, AuthProvider, client-key path, or token-file path.

Choose **Kubeconfig file** in Cluster Explorer and select this temporary file. KubeCanvas reads it into memory but does not save it. Securely delete the file and clear terminal/editor credential history after disconnecting; deleting the file alone does not revoke the token.

## Expiry, denial, and cleanup

- A `401`/expired credential requires a fresh TokenRequest token, not a longer-lived fallback.
- A `403` means the identity lacks a required discovery or Get/List/Watch permission. Add only the specific intended rule; inaccessible resources are omitted or warned about rather than fabricated.
- Unknown CA/TLS errors usually mean the wrong cluster CA or server was selected. Do not disable TLS verification.
- Remove the example identity when no longer needed:

```sh
kubectl delete clusterrolebinding kubecanvas-reader-discovery --ignore-not-found
kubectl delete clusterrole kubecanvas-reader-discovery --ignore-not-found
kubectl delete rolebinding kubecanvas-reader --namespace default --ignore-not-found
kubectl delete role kubecanvas-reader --namespace default --ignore-not-found
kubectl delete serviceaccount kubecanvas-reader --namespace default --ignore-not-found
```

TokenRequest credentials cannot be revoked individually by deleting a local file. Delete the identity or its bindings when access must end, and let short-lived tokens expire.
