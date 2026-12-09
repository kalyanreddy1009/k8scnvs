# Install, run, and troubleshoot

KubeCanvas is local-first. Ordinary editing, learning, simulation, and exports do not require a cluster, helper, account, or AI key. Use only the optional components you need.

## Local application

Requirements: Node.js 26 and npm 11. From the repository root:

```sh
npm ci
npm run dev
```

Open the printed literal-loopback URL. For a production preview:

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

The Vite preview serves only the static application; it does not start either optional helper. Do not expose the development or preview server on a public interface.

## Optional Helm/Kustomize helper

Install the pinned Go toolchain described in `docs/DEPENDENCIES.md`, then use the dedicated launcher instead of `npm run dev`:

```sh
npm run helper:dev -- --host 127.0.0.1 --port 5173
```

This builds and starts the M5 helper with a private per-start session. It renders local virtual files through official SDKs. Remote charts, bases, plugins, post-renderers, and repository updates are not downloaded or executed.

**OS-principal requirement:** optional helpers require one trusted OS principal per network namespace and **must not run on shared multi-user hosts**. Loopback and fetch metadata do not authenticate another local OS account, and the pairing response could disclose the session token for bounded rendering or transient queue displacement. Use browser-only workflows with helpers disabled where that precondition cannot be enforced.

## Optional cluster, telemetry, and AI helper

Use the separate M6 launcher:

```sh
npm run cluster:dev -- --host 127.0.0.1 --port 5173
```

Starting the ordinary or M5 launcher does not enable cluster access. In **Cluster Explorer**, choose either a kubeconfig file or **Manual token**, then explicitly select a context and read a snapshot. The helper permits discovery/Get/List/Watch over its resource allowlist only: no Secret resources, writes, impersonation, proxies, log retrieval, or arbitrary exec.

See `docs/CLUSTER_CREDENTIALS.md` for least-privilege RBAC and both credential paths. Kubeconfigs and tokens are held in memory, not saved in projects or browser storage. Disconnect before closing a shared browser session.

### Telemetry destinations

Set these only when starting the cluster helper:

| Variable | Purpose | Example |
| --- | --- | --- |
| `KUBECANVAS_PROMETHEUS_URL` | Prometheus HTTP API | `http://127.0.0.1:9090` |
| `KUBECANVAS_OTEL_URL` | OpenTelemetry Collector Prometheus exporter | `http://127.0.0.1:19090` |

Each must be an exact HTTP(S) literal-loopback origin with an explicit port. Requests cannot choose another destination. Bash example:

```sh
KUBECANVAS_PROMETHEUS_URL=http://127.0.0.1:9090 \
KUBECANVAS_OTEL_URL=http://127.0.0.1:19090 \
npm run cluster:dev -- --host 127.0.0.1 --port 5173
```

PowerShell example:

```powershell
$env:KUBECANVAS_PROMETHEUS_URL = 'http://127.0.0.1:9090'
$env:KUBECANVAS_OTEL_URL = 'http://127.0.0.1:19090'
npm run cluster:dev -- --host 127.0.0.1 --port 5173
```

No series, empty points, and provider failure are not presented as healthy zero traffic.

### Environment-only AI

AI is disabled unless the helper starts with both `KUBECANVAS_AI_PROVIDER` and `KUBECANVAS_AI_MODEL`. Provider values are `ollama` or `openai`.

- Ollama uses fixed `http://127.0.0.1:11434`; `KUBECANVAS_AI_API_KEY` must be absent.
- OpenAI uses fixed HTTPS `https://api.openai.com:443`; set `KUBECANVAS_AI_API_KEY` directly in the trusted helper process environment.
- There is no configurable production AI destination override.

Set a key without writing it into the repository, Docker build arguments, documentation, screenshots, or command output. For example, after setting it through your operating system's approved secret mechanism, pass only the variable name in container commands. Environment values may still be visible to local administrators and process/container inspection.

Every completion displays the exact sanitized outbound context and requires fresh consent. AI has no tools and cannot mutate projects or clusters. Output is labelled **NOT VERIFIED**. Fixture coverage is not live-provider verification; live AI remains **NOT VERIFIED**.

## Container

For the pinned, non-root app-plus-helper image, exact build/run commands, same-origin helper proxy, mounts, and smoke test, see `docs/CONTAINER.md`. Publish only `127.0.0.1:8080:8080`; do not mount the Docker socket or bake credentials into the image. Container loopback refers to the container, not the Docker host.

## Verification and CI

- `docs/KIND.md`: managed pinned kind create/check/delete lifecycle.
- `docs/CI.md`: local workflow contract and the gates represented in CI.
- `docs/ACCEPTANCE.md`: executed evidence and explicit limitations.

GitHub-hosted execution, real GKE/EKS, live AI, exhaustive accessibility, and cross-browser behavior are not claimed unless separately recorded as verified.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Cluster helper unavailable | Start with `npm run cluster:dev`, not ordinary `npm run dev`; use the printed `127.0.0.1` URL and preserve the per-start browser session. |
| Helm/Kustomize helper unavailable | Start with `npm run helper:dev`; remote-only content remains intentionally unsupported. |
| Kubeconfig rejected | Use an inline CA and inline/token credentials, an HTTPS server without userinfo/query/fragment, and no proxy, impersonation, host credential paths, Exec, or AuthProvider unless the specific M7 cloud path explicitly allows it. |
| Token expired or unauthorized | Create a fresh short-lived TokenRequest token and reconnect. Check namespace, RBAC verbs, and API server/CA selection; do not switch to a long-lived legacy Secret token. |
| Some observed kinds are missing | Check restrictive RBAC and snapshot warnings. KubeCanvas does not invent inaccessible resources. Secret resources are always excluded. |
| Telemetry unavailable | Verify the exact loopback origin and explicit port at helper startup. In a container, loopback is inside that container. |
| AI unavailable | Verify provider/model environment, fixed destination, and key rules. Port 11434 must be available for the private AI fixture during its E2E suite; reviewer/user manages any real Ollama listener. |
| Performance check fails | Preserve the raw result and CPU profile. Do not loosen the assertion; rerun without unrelated load and report every measurement. |
| Secrets are not saved | This is the default-deny boundary. Opt-in persistence and exports are separate decisions; KubeCanvas is not encrypted credential storage. |
