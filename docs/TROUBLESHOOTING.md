# k8scnvs troubleshooting

Find your symptom, then follow the fix. For feature details see the [user guide](USER_GUIDE.md). For install options see [DEPLOYMENT.md](DEPLOYMENT.md).

## The app does not open

**Port 8080 is in use (Docker).** Docker reports that the port is already allocated. Pick another host port and keep the loopback address:

```sh
docker run --rm -p 127.0.0.1:8081:8080 docker.io/kalyanreddy1009/k8scnvs:latest
```

Then open `http://127.0.0.1:8081`. Pairing for the optional helpers checks the exact host and port you use, so always open the same URL you published.

**Port in use (from source).** Vite picks the next free port and prints it. Open the printed URL. For the helper launchers, pass a different `--port`.

**The Docker image will not pull.** The image is published from v1.0.0 on. Before the first release exists, build it yourself: `docker build --tag k8scnvs:local .` (see [CONTAINER.md](CONTAINER.md)).

**Check health.** `http://127.0.0.1:8080/healthz` should answer when the container runs.

## The container is published on a non-loopback address

Warning: do not run `-p 8080:8080` or `-p 0.0.0.0:8080:8080`. The server inside the container has to listen on all interfaces so Docker can forward to it, so publishing on every interface exposes an unauthenticated app and the helper pairing endpoints to other machines on your network. It has no TLS and no login.

Fix: stop the container and publish only on loopback:

```sh
docker run --rm -p 127.0.0.1:8080:8080 docker.io/kalyanreddy1009/k8scnvs:latest
```

If you need remote access, put it behind something that adds authentication and TLS. Do not run the helpers on shared multi-user hosts.

## Helm Explorer says "Helper not running" or the helper is not reachable

You see "Local rendering helper is unavailable. Start k8scnvs with the helper enabled." The helper is off by default. The page shows a setup panel with copyable commands and a **Check again** button. Check:

- From source, you must start with `npm run helper:dev -- --host 127.0.0.1 --port 5173`, not `npm run dev`. It needs the Go toolchain in [DEPENDENCIES.md](DEPENDENCIES.md).
- In Docker, add `-e K8SCNVS_ENABLE_RENDER_HELPER=1`. The value must be exactly `1`. `true` does nothing.
- Open the app on the literal `http://127.0.0.1:<port>` URL, not `localhost` and not another hostname. The pairing request is rejected for other hosts.
- Reload the page. A helper restart creates a new session. If the page was open across a restart, reload it.
- The same applies to "Cluster helper is unavailable. Start k8scnvs with the cluster helper enabled." Use `npm run cluster:dev` or `K8SCNVS_ENABLE_CLUSTER_HELPER=1`. The ordinary and Helm launchers do not start it.

## Pairing failed

Pairing is how the browser gets its per-start session token. It fails when the request does not look like it came from the same origin on the loopback address.

- Use `127.0.0.1`, not `localhost`, a LAN IP, or a hostname.
- Do not open the app through a reverse proxy or port forward that rewrites the Host header.
- In Docker the published port and the URL must match (`-p 127.0.0.1:8080:8080` and `http://127.0.0.1:8080`).
- Reload after restarting the helper or container. Stored pairing lives in sessionStorage for the tab only.
- Blocking storage or cookies for the site does not stop pairing, but a hardened browser profile that blocks same-origin fetches can.

## Helm and Kustomize render errors

| What you see | Meaning and fix |
| --- | --- |
| "Remote dependencies or bases were not downloaded. Provide local vendored content and render again." | The chart or overlay refers to remote content. Vendor the dependency into `charts/` or copy the base locally. |
| "The renderer returned warning ..." or "Remote content was not downloaded; a vendored local copy was used where available." | A warning, not a failure. |
| "Rendering failed safely. The current graph was preserved." | The render failed. Check template syntax, values, and that every file is in the import. |
| Render timed out ("The local rendering helper timed out.") | Renders stop after 10 seconds, and the page reports a timeout if the helper does not answer within 15 seconds. Simplify the chart or overlay. |
| "The local rendering helper returned too much output." | Output over 8 MiB. Reduce what the chart renders. |
| Codes such as `INVALID_RENDERED_OUTPUT` | Rendered YAML with aliases or merge keys is rejected. Remove them from templates. |
| `PLUGINS_DISABLED` | Helm plugins and post-renderers are disabled by design. |
| `INVALID_DEPENDENCY`, `TEMPLATE_RENDER_FAILED` | Fix the chart. Dependencies must be local. |
| "Render cancelled. The previous source and graph were preserved." | You clicked **Cancel render**. |

Files chosen for rendering have their own limits, lower than those of a normal import: 200 files, 1 MiB per file, 8 MiB in total.

## Kubeconfig rejected

The cluster helper is strict. A rejected file shows one of these messages (all code `INVALID_KUBECONFIG`).

| Message | Cause |
| --- | --- |
| "kubeconfig is empty or exceeds the size limit" | Empty, or larger than 1 MiB. |
| "kubeconfig could not be parsed safely" | Not valid kubeconfig YAML, or it has no contexts. |
| "kubeconfig contains an unsafe cluster transport" | A cluster uses `insecure-skip-tls-verify`, a `proxy-url`, a `certificate-authority` file path, or a server that is not an absolute HTTPS URL (or has userinfo, query, or fragment). |
| "kubeconfig contains unsupported credentials or impersonation" | A user has an `auth-provider`, a `client-certificate` or `client-key` file path, a `tokenFile`, any impersonation field (`as`, `as-uid`, `as-groups`, `as-user-extra`), or an `exec` block. |
| "kubeconfig contains an unresolved context" | A context points at a missing cluster or user, or has an empty name. |
| "kubeconfig contains an invalid namespace" | A context namespace is not a DNS-1123 label. |
| "kubeconfig current context is unresolved" | `current-context` names a context that does not exist. |

Fixes:

- Use inline data: `certificate-authority-data`, and `client-certificate-data` and `client-key-data` if needed, not file paths. Kind and many managed clusters already do this.
- Remove proxies and impersonation. Never disable TLS verification.
- For a cluster that needs a file path or provider plugin, use **Manual token** with a short-lived ServiceAccount token. See [CLUSTER_CREDENTIALS.md](CLUSTER_CREDENTIALS.md).
- For GKE or EKS `exec` entries: only `gke-gcloud-auth-plugin` with exactly `--use_application_default_credentials`, and a fixed `aws eks get-token --cluster-name <name>` shape (optional `--region`, `--role-arn`, `--output json`) are accepted, after you confirm the plan. Bare-mode GKE, other commands, extra flags, and `interactiveMode: Always` are refused with "cloud exec" errors. Real GKE and EKS are NOT VERIFIED. The container has no cloud CLIs, so run the helper from source on the host.

Manual token form errors appear before anything is sent:

- "HTTPS server URL must be absolute and contain no userinfo, query, fragment, whitespace, or control characters."
- "CA certificate must contain only valid PEM CERTIFICATE blocks." Private keys are refused.
- "Token must be nonblank, at most 4096 characters, and contain no whitespace or control characters."
- "Namespace must be an optional DNS1123 label."

## Cluster connection problems

- **401 or expired token.** Create a fresh token (`kubectl create token ...`) and connect again. Manual tokens are not refreshed.
- **403, or some kinds are missing.** The identity lacks list or watch rights. Add only the specific rules you need. k8scnvs warns about what it could not read and never invents resources. Secrets are always excluded.
- **TLS or unknown authority.** The CA or server is wrong. Do not disable verification.
- **Kind cluster unreachable from Docker.** A kubeconfig that points at `https://127.0.0.1:<port>` refers to the container, not your host. Run the cluster helper from source (`npm run cluster:dev`).
- **Kind will not start.** Docker must use cgroup v2: `docker info --format '{{.CgroupVersion}}'` must print `2`. See [KIND.md](KIND.md).
- **Watch stopped.** Limits of 1024 events or 9 MiB per connection, or an unrecoverable protocol error, end it. Click **Start watch** again, or refresh the snapshot.
- **Snapshot too large.** Over 500 resources fails. Set the **Namespace (optional)** field to narrow the read.

## AI unavailable

The panel says "AI unavailable: no AI provider is configured." Check:

- The cluster helper must start with both `K8SCNVS_AI_PROVIDER` (`ollama` or `openai`) and `K8SCNVS_AI_MODEL`.
- Ollama: it must listen on `http://127.0.0.1:11434` on the same machine as the helper. In Docker that means inside the container, so use the from-source helper for a host Ollama. `K8SCNVS_AI_API_KEY` must not be set.
- OpenAI: `K8SCNVS_AI_API_KEY` must be set in the helper's own environment. In Docker, pass the variable name only, `-e K8SCNVS_AI_API_KEY`.
- The send button stays disabled until you tick the consent box and the question is valid (1 to 2048 bytes) with context prepared.
- Requests time out after 35 seconds. Codes `AI_UNAVAILABLE`, `AI_UNAUTHORIZED`, `AI_PROVIDER_REJECTED`, and `AI_RESPONSE_LIMIT` mean the provider was unreachable, refused the key, rejected the request, or answered with too much text.
- Live AI is NOT VERIFIED. Report problems with the exact error code, never with keys.

## Telemetry shows nothing

- Set `K8SCNVS_PROMETHEUS_URL` or `K8SCNVS_OTEL_URL` when starting the helper. They are not changeable from the UI. The panel says "No telemetry providers are configured" otherwise.
- The URL must be an `http://` or `https://` literal loopback origin with an explicit port, such as `http://127.0.0.1:9090`. `localhost` is not accepted. In Docker, loopback is the container.
- "No series" or empty points means the provider returned nothing. It is not shown as zero traffic.

## Browser storage was cleared

Projects, variants, the theme, the editor position, and lesson progress live only in this browser. Clearing site data, using a private window, or switching browser or profile removes them, and they cannot be recovered. What to do:

- Re-import your YAML from your files. k8scnvs never held the only copy if you keep your manifests in version control.
- Use **Project configuration (JSON)** from the **Export** menu regularly as a backup, and **Download YAML (current manifest)** for single files.
- A status of "Storage unavailable" means the browser blocks or has filled IndexedDB. Free space or allow storage for the site, then click **Retry save** in **Saved projects**.
- "Save conflict" means another tab changed the same project. Close the other tab and reload.
- Secret files show **Not saved** by design and disappear after a reload unless you opted in. Keep your own copy.

## A large project opens on a map, or feels slow

Above 200 resources in more than one namespace, the diagram opens on the **Project map** instead of every card. Nothing is missing: press a namespace to open it, or press **Show everything at once**.

- Work in one namespace while you edit. It stays quicker than the view of everything.
- A card you cannot see is not drawn, so the Tab key does not reach it. Choose the resource in the explorer instead. The diagram moves to it.
- Below 42% zoom, cards show only their name. Zoom in to read the rest.
- **Expected Pods are cut short.** One workload shows at most 500 expected Pods, and a project shows at most 5,000 expected resources. A diagnostic names the workload.

## Imports fail

| Message | Fix |
| --- | --- |
| "Choose a .yaml or .yml file." / "Choose a .zip archive." | Wrong file type. |
| "Import is limited to YAML files of 4 MiB or less." | Split the file. |
| "ZIP archive: compressed input exceeds 10 MiB." | Use a smaller archive. |
| "ZIP archive: entry count exceeds 500." / "Folder: entry count exceeds 500." | Import fewer files at once. |
| "...: total uncompressed size exceeds 16 MiB during decompression." | Too much YAML in one import. |
| "...: compression ratio exceeds 200:1 during decompression." | The archive looks like a zip bomb. |
| "...: path traversal is not allowed." / "absolute paths or drive traversal are not allowed." | Re-create the archive with relative paths. |
| "...: YAML must be valid UTF-8." | Re-save the file as UTF-8. |
| "ZIP archive: no .yaml or .yml files found." | Nothing importable inside. |
| "Import cancelled because the workspace changed while reading." | You edited during the import. Retry. |
