# k8scnvs

k8scnvs is a visual Kubernetes canvas: design, inspect and understand manifests, Helm charts and clusters as a graph, in your browser, with everything running on your own machine.

## Quick start

```sh
docker run --rm -p 127.0.0.1:8080:8080 docker.io/kalyanreddy1009/k8scnvs:latest
```

Then open <http://127.0.0.1:8080>.

## Security note

Publish the port only to `127.0.0.1`, as shown above. Do not expose k8scnvs on a public or shared network interface.

## Releases

Release pending: v1.0.0 will be the first published image.

## Licence

AGPL-3.0-only. A commercial licence is available for use that does not fit the AGPL.

Source code, documentation and issues: https://github.com/kalyanreddy1009/k8scnvs
