# k8scnvs container

The local image contains the production static app, a Node-standard-library server, and the optional Go helpers for rendering and cluster access. The final stage is pinned `node:26-bookworm-slim`, runs as the existing `node` user (UID 1000), and has no npm installation step or project dependencies. Application files are root-owned and read-only to that user. No socket, package manager, shell utilities, source tree, tests, or credentials are added to the final stage.

> **Warning: publish only as `-p 127.0.0.1:8080:8080`.** Never publish the port on a shared or untrusted network, and do not attach the container to shared Docker networks. The pairing endpoints rely on request headers that any non-browser client can forge, so anyone who can reach the port can pair with the helpers and use them, including spending the operator's AI key (`K8SCNVS_AI_API_KEY`) through the AI helper.

## Build

From the repository root:

```sh
docker build --tag k8scnvs .
```

The Dockerfile pins the Node and Go base images by Docker Hub multi-architecture index digest. Recheck and update those digests deliberately when updating a base; do not replace them with an unverified value. The build uses `npm ci && npm run build` in the Node stage and compiles both helpers with `CGO_ENABLED=0` in the Go stage. No image push is part of the build or smoke test.

## Static app only (default)

```sh
docker run --rm \
  --name k8scnvs \
  -p 127.0.0.1:8080:8080 \
  k8scnvs
```

Open exactly <http://127.0.0.1:8080>. Health is available at <http://127.0.0.1:8080/healthz>. Stop with `docker stop k8scnvs` or Ctrl-C. The Node process is PID 1 and forwards SIGTERM to both optional children before removing their private session directory.

Neither helper starts by default. Setting another value, including `true`, does not enable one; the required value is exactly `1`. `K8SCNVS_ENABLE_M5_HELPER` is still accepted as the older name of `K8SCNVS_ENABLE_RENDER_HELPER`.

## Optional helper sessions

Enable either independently, or both:

```sh
docker run --rm \
  --name k8scnvs \
  -p 127.0.0.1:8080:8080 \
  -e K8SCNVS_ENABLE_RENDER_HELPER=1 \
  -e K8SCNVS_ENABLE_CLUSTER_HELPER=1 \
  k8scnvs
```

The existing same-origin pairing endpoints are:

- `GET /__k8scnvs/helper-session` when `K8SCNVS_ENABLE_RENDER_HELPER=1`.
- `GET /__k8scnvs/cluster-session` when `K8SCNVS_ENABLE_CLUSTER_HELPER=1`.

Both require the exact `Host: 127.0.0.1:8080` and `Sec-Fetch-Site: same-origin`, return JSON with `Cache-Control: no-store`, and validate the private helper session file. The returned `url` is always `http://127.0.0.1:8080`, so the browser calls the same-origin Node proxy rather than an unreachable container-loopback port. Pairing responses contain per-start session tokens: do not print, copy into logs, or persist them.

Helpers remain bound to ephemeral container-loopback ports, which are never published. The proxy validates those private targets and permits only POST requests to the existing exact routes:

- Rendering: `/v1/health`, `/v1/render/helm`, `/v1/render/kustomize`, `/v1/jobs/status`, `/v1/jobs/cancel`.
- Cluster: `/v1/health`, `/v1/cluster/contexts`, `/v1/cluster/exec/prepare`, `/v1/cluster/snapshot`, `/v1/cluster/watch`, `/v1/cluster/disconnect`, `/v1/telemetry/providers`, `/v1/telemetry/query`, `/v1/ai/status`, `/v1/ai/complete`.

When both helpers are enabled, `/v1/health` defaults to the rendering helper; a valid cluster session token selects the cluster helper instead, so both browser clients retain working health checks. The proxy forwards the session token, Origin, Authorization, and request body with backpressure, sets the internal Host to the validated helper host, and preserves helper status, content type, cache headers, streaming watch data, and disconnect cancellation. Unknown routes, query-bearing proxy URLs, non-POST methods, and non-loopback Host headers are rejected. No request/response body or token is logged.

Session files are created by the helpers with mode `0600` beneath a private temporary directory and removed at shutdown.

For local checks with the same request metadata a browser sends:

```sh
curl --fail \
  -H 'Host: 127.0.0.1:8080' \
  -H 'Sec-Fetch-Site: same-origin' \
  http://127.0.0.1:8080/__k8scnvs/helper-session
```

That command displays a live token, so use it only in a trusted local terminal; the automated smoke check validates responses without printing them.

## Kubeconfig access

No kubeconfig is baked into the image. The browser flow reads a user-selected kubeconfig file in the browser and sends its content through the authenticated same-origin proxy to the cluster helper; a container kubeconfig mount is **not required or consumed by that flow**. Select the file through the k8scnvs UI as usual.

If a separate, deliberate in-container helper workflow needs the file at the conventional location, mount exactly one file read-only at runtime:

```sh
docker run --rm \
  --name k8scnvs \
  -p 127.0.0.1:8080:8080 \
  -e K8SCNVS_ENABLE_CLUSTER_HELPER=1 \
  --mount type=bind,source="$HOME/.kube/config",target=/home/node/.kube/config,readonly \
  k8scnvs
```

On PowerShell, use `source="${HOME}\.kube\config"`. This mount does not replace the browser file picker and does not make credentials part of the image. Never mount the Docker socket, a writable home directory, or an entire credentials directory. Anyone with Docker daemon access can inspect mounts and container configuration.

## Telemetry and AI

The cluster helper receives startup telemetry destinations through `K8SCNVS_PROMETHEUS_URL` and `K8SCNVS_OTEL_URL`, mapped to its existing approved loopback-origin flags. Loopback means **inside the container**, not the Docker host. These optional URLs must satisfy the cluster helper's exact literal-loopback and explicit-port validation.

AI remains disabled unless the cluster helper receives its existing provider and model environment. For OpenAI, export `K8SCNVS_AI_API_KEY` in the trusted current shell and pass the variable without putting its value in the command:

```sh
docker run --rm \
  --name k8scnvs \
  -p 127.0.0.1:8080:8080 \
  -e K8SCNVS_ENABLE_CLUSTER_HELPER=1 \
  -e K8SCNVS_PROMETHEUS_URL \
  -e K8SCNVS_OTEL_URL \
  -e K8SCNVS_AI_PROVIDER \
  -e K8SCNVS_AI_MODEL \
  -e K8SCNVS_AI_API_KEY \
  k8scnvs
```

Do not use Docker build arguments, `ENV`, copied `.env` files, or committed credential files for keys. Docker environment values are visible to Docker administrators through inspection. The production server discards helper stdout/stderr and never logs provider configuration, keys, pairing responses, tokens, or proxied request/response bodies. OpenAI still makes its existing fixed HTTPS provider connection; Ollama uses its existing fixed loopback address inside the container.

## Server environment

- `K8SCNVS_BIND_HOST` (default `0.0.0.0`): the interface the Node server binds. The container needs `0.0.0.0` for Docker port forwarding. Outside Docker, set `127.0.0.1`. The value must be an IPv4 or IPv6 address literal; anything else makes the server exit with an error at start.
- `K8SCNVS_PORT` (default `8080`): the listen port, an integer from 1 to 65535. The same-origin checks and the helper origin follow this port. The container and its documentation use the default.

Every response carries a `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff`. The policy does not allow `'unsafe-eval'`: schema validators are precompiled at build time (`npm run schemas:compile`); see `docs/SECURITY_REVIEW.md`.

## Security limits and smoke test

- Publish only `127.0.0.1:8080:8080`. The server must bind `0.0.0.0` inside the container for Docker forwarding, but publishing on `0.0.0.0` would expose an unauthenticated static server and live helper pairing to other machines.
- The server provides HTTP, not TLS. Do not expose it through a public reverse proxy without adding appropriate authentication and transport security.
- The rendering helper stays network-denied. Enabling the cluster helper deliberately permits its existing cluster, telemetry, and AI connections. The same-origin proxy is an exact-route allowlist, not an arbitrary proxy; it adds no Secret list/watch, write, exec, log, or other network capability.
- Session tokens are per start, not durable credentials. Browser pairing security depends on using the literal `127.0.0.1` URL and preserving the same-origin checks.
- **One trusted OS principal per network namespace is required.** Loopback and fetch metadata do not authenticate the OS user behind a non-browser TCP client. The optional helpers **must not run on shared multi-user hosts**: another OS account could reproduce those headers and receive the session token for bounded rendering or transient queue displacement. Use browser-only workflows with helpers disabled where that precondition cannot be enforced. Extra headers do not provide OS-peer authentication.
- The smoke test requires an already usable Docker daemon. It will not change daemon settings, bypass Docker Desktop sign-in/user management, or push an image. If Docker is stopped, start Docker Desktop manually only to run this container check.

Run all container build and runtime checks:

```sh
node --check scripts/production-server.mjs
node --check scripts/container-smoke.mjs
node scripts/container-smoke.mjs
```

The smoke script builds `k8scnvs`, checks the static app, health, UID/image user, default-disabled pairing, loopback Host enforcement, and rejection of unknown/non-POST proxy routes. In separate rendering-only and cluster-only containers, it POSTs `{version:1}` with the real pairing token to the returned same-origin URL and requires a real helper health response through Node. The cluster-only check also sends `/v1/cluster/exec/prepare` with an empty kubeconfig and requires a safe `INVALID_KUBECONFIG` response without session-token disclosure. It repeats both health checks in a dual-helper container and verifies that neither a fake credential canary nor session tokens appear in logs. All four uniquely named smoke containers are removed and confirmed absent on success or failure. The local image remains for inspection.
