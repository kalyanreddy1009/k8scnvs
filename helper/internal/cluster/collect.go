// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"
)

const (
	defaultRequestTimeout = 8 * time.Second
	maxCollectedRawBytes  = 7 << 20
)

type collectOptions struct {
	pageSize              int64
	requestTimeout        time.Duration
	wrapTransport         func(http.RoundTripper) http.RoundTripper
	cloudExecConfirmation *CloudExecPlan
	cloudExecRuntime      *cloudExecRuntime
}

type allowedResource struct {
	group    string
	version  string
	kind     string
	resource string
}

type resourceTarget struct {
	gvr        schema.GroupVersionResource
	apiVersion string
	kind       string
	namespaced bool
}

var resourceAllowlist = []allowedResource{
	{group: "", version: "v1", kind: "Pod", resource: "pods"},
	{group: "", version: "v1", kind: "Service", resource: "services"},
	{group: "", version: "v1", kind: "Node", resource: "nodes"},
	{group: "", version: "v1", kind: "Namespace", resource: "namespaces"},
	{group: "", version: "v1", kind: "ConfigMap", resource: "configmaps"},
	{group: "", version: "v1", kind: "PersistentVolumeClaim", resource: "persistentvolumeclaims"},
	{group: "", version: "v1", kind: "PersistentVolume", resource: "persistentvolumes"},
	{group: "", version: "v1", kind: "ServiceAccount", resource: "serviceaccounts"},
	{group: "", version: "v1", kind: "ResourceQuota", resource: "resourcequotas"},
	{group: "", version: "v1", kind: "LimitRange", resource: "limitranges"},
	{group: "apps", version: "v1", kind: "Deployment", resource: "deployments"},
	{group: "apps", version: "v1", kind: "ReplicaSet", resource: "replicasets"},
	{group: "apps", version: "v1", kind: "StatefulSet", resource: "statefulsets"},
	{group: "apps", version: "v1", kind: "DaemonSet", resource: "daemonsets"},
	{group: "apps", version: "v1", kind: "Job", resource: "jobs"},
	{group: "batch", version: "v1", kind: "Job", resource: "jobs"},
	{group: "batch", version: "v1", kind: "CronJob", resource: "cronjobs"},
	{group: "discovery.k8s.io", version: "v1", kind: "EndpointSlice", resource: "endpointslices"},
	{group: "networking.k8s.io", version: "v1", kind: "Ingress", resource: "ingresses"},
	{group: "networking.k8s.io", version: "v1", kind: "NetworkPolicy", resource: "networkpolicies"},
	{group: "storage.k8s.io", version: "v1", kind: "StorageClass", resource: "storageclasses"},
	{group: "autoscaling", version: "v2", kind: "HorizontalPodAutoscaler", resource: "horizontalpodautoscalers"},
	{group: "scheduling.k8s.io", version: "v1", kind: "PriorityClass", resource: "priorityclasses"},
	{group: "rbac.authorization.k8s.io", version: "v1", kind: "Role", resource: "roles"},
	{group: "rbac.authorization.k8s.io", version: "v1", kind: "RoleBinding", resource: "rolebindings"},
	{group: "rbac.authorization.k8s.io", version: "v1", kind: "ClusterRole", resource: "clusterroles"},
	{group: "rbac.authorization.k8s.io", version: "v1", kind: "ClusterRoleBinding", resource: "clusterrolebindings"},
}

func Collect(ctx context.Context, kubeconfig, contextName, namespace string) (*Result, *Error) {
	return collect(ctx, kubeconfig, contextName, namespace, collectOptions{})
}

func CollectWithCloudExecConfirmation(ctx context.Context, kubeconfig, contextName, namespace string, confirmation *CloudExecPlan) (*Result, *Error) {
	return collect(ctx, kubeconfig, contextName, namespace, collectOptions{cloudExecConfirmation: confirmation})
}

func collect(ctx context.Context, kubeconfig, contextName, namespace string, options collectOptions) (*Result, *Error) {
	started := time.Now().UTC()
	config, configErr := loadCloudKubeconfig(kubeconfig)
	if configErr != nil {
		return nil, configErr
	}
	if namespace != "" && len(validation.IsDNS1123Label(namespace)) != 0 {
		return nil, failure("INVALID_NAMESPACE", "requested namespace is invalid")
	}
	pageSize := options.pageSize
	if pageSize == 0 {
		pageSize = DefaultPageSize
	}
	if pageSize < 1 || pageSize > DefaultPageSize {
		return nil, failure("INVALID_REQUEST", "collection page size is invalid")
	}
	requestTimeout := options.requestTimeout
	if requestTimeout == 0 {
		requestTimeout = defaultRequestTimeout
	}
	runtimeOptions := options.cloudExecRuntime
	if runtimeOptions == nil {
		runtimeOptions = defaultCloudExecRuntime()
	}
	restConfig, serverURL, configErr := restConfigForCloud(config, contextName, requestTimeout, options.cloudExecConfirmation, runtimeOptions)
	if configErr != nil {
		return nil, configErr
	}
	var closeIdleConnections func()
	cloudExecWrap := restConfig.WrapTransport
	restConfig.WrapTransport = func(base http.RoundTripper) http.RoundTripper {
		if cloudExecWrap != nil {
			base = cloudExecWrap(base)
		}
		var transport http.RoundTripper = &readOnlyTransport{base: base, serverURL: serverURL}
		if options.wrapTransport != nil {
			transport = options.wrapTransport(transport)
		}
		if closer, ok := transport.(interface{ CloseIdleConnections() }); ok {
			closeIdleConnections = closer.CloseIdleConnections
		}
		return transport
	}
	httpClient, err := rest.HTTPClientFor(restConfig)
	if err != nil {
		return nil, failure("INVALID_KUBECONFIG", "inline kubeconfig credentials are invalid")
	}
	httpClient.CheckRedirect = func(*http.Request, []*http.Request) error { return errRedirectBlocked }
	defer func() {
		httpClient.CloseIdleConnections()
		if closeIdleConnections != nil {
			closeIdleConnections()
		}
	}()
	discoveryClient, err := discovery.NewDiscoveryClientForConfigAndClient(restConfig, httpClient)
	if err != nil {
		return nil, failure("INVALID_KUBECONFIG", "cluster discovery client could not be initialized")
	}
	dynamicClient, err := dynamic.NewForConfigAndClient(restConfig, httpClient)
	if err != nil {
		return nil, failure("INVALID_KUBECONFIG", "cluster read client could not be initialized")
	}

	version, err := discoveryClient.ServerVersionWithContext(ctx)
	if err != nil {
		return nil, clusterReadError(err)
	}
	resourceLists, partialDiscovery, discoveryErr := boundedDiscovery(ctx, discoveryClient)
	if discoveryErr != nil {
		return nil, clusterReadError(discoveryErr)
	}
	result := &Result{Resources: []ObservedResource{}, Warnings: []Warning{}, Provenance: Provenance{ResourceVersions: map[string]string{}}}
	if partialDiscovery {
		result.Warnings = append(result.Warnings, Warning{Code: "PARTIAL_DISCOVERY", Message: "some API groups were unavailable during discovery"})
	}
	targets := discoverTargets(resourceLists)
	selectedContext := config.Contexts[contextName]
	selectedNamespace := namespace
	if selectedNamespace == "" {
		selectedNamespace = selectedContext.Namespace
	}
	rawBytes := 0
	stopped := false
	for _, target := range targets {
		if stopped {
			break
		}
		namespaceOption := ""
		if target.namespaced {
			namespaceOption = selectedNamespace
		}
		continueToken := ""
		mismatchReported := false
		for {
			list, listErr := dynamicClient.Resource(target.gvr).Namespace(namespaceOption).List(ctx, metav1.ListOptions{Limit: pageSize, Continue: continueToken})
			if listErr != nil {
				switch {
				case apierrors.IsForbidden(listErr):
					result.Warnings = append(result.Warnings, Warning{Code: "ACCESS_DENIED", Message: "the supplied identity is not allowed to list " + target.gvr.Resource})
				case apierrors.IsNotFound(listErr), apierrors.IsMethodNotSupported(listErr):
					result.Warnings = append(result.Warnings, Warning{Code: "RESOURCE_UNAVAILABLE", Message: target.gvr.Resource + " became unavailable during collection"})
				default:
					return nil, clusterReadError(listErr)
				}
				break
			}
			result.Provenance.ResourceVersions[gvrKey(target.gvr)] = list.GetResourceVersion()
			observedAt := time.Now().UTC().Format(time.RFC3339Nano)
			for index := range list.Items {
				if len(result.Resources) >= MaxObjects {
					result.Warnings = append(result.Warnings, Warning{Code: "OBJECT_LIMIT", Message: "collection stopped at the 500 object limit"})
					stopped = true
					break
				}
				resource, matches, observeErr := observeResource(target, &list.Items[index], contextName, observedAt)
				if observeErr != nil {
					return nil, failure("COLLECTION_FAILED", "an observed object could not be encoded safely")
				}
				if !matches {
					if !mismatchReported {
						result.Warnings = append(result.Warnings, Warning{Code: "RESOURCE_TYPE_MISMATCH", Message: "some " + target.gvr.Resource + " did not match their discovered resource type and were left out"})
						mismatchReported = true
					}
					continue
				}
				rawBytes += len(resource.Raw)
				if rawBytes > maxCollectedRawBytes {
					return nil, failure("RESPONSE_TOO_LARGE", "cluster snapshot exceeds the response size limit")
				}
				result.Resources = append(result.Resources, resource)
			}
			if stopped {
				break
			}
			continueToken = list.GetContinue()
			if continueToken == "" {
				break
			}
		}
	}
	completed := time.Now().UTC().Format(time.RFC3339Nano)
	result.Provenance = Provenance{
		Context: contextName, ServerVersion: version.GitVersion, ObservedAt: completed,
		CollectionStartedAt: started.Format(time.RFC3339Nano), CollectionCompletedAt: completed,
		ResourceVersions: result.Provenance.ResourceVersions,
	}
	return result, nil
}

func observeResource(target resourceTarget, original *unstructured.Unstructured, contextName, observedAt string) (ObservedResource, bool, error) {
	object := original.DeepCopy()
	if (object.GetKind() != "" && object.GetKind() != target.kind) || (object.GetAPIVersion() != "" && object.GetAPIVersion() != target.apiVersion) {
		return ObservedResource{}, false, nil
	}
	unstructured.RemoveNestedField(object.Object, "metadata", "managedFields")
	raw, err := json.Marshal(object.Object)
	if err != nil {
		return ObservedResource{}, false, err
	}
	group := target.gvr.Group
	if group == "" {
		group = "core"
	}
	namespace := object.GetNamespace()
	idNamespace := namespace
	if idNamespace == "" {
		idNamespace = "<cluster>"
	}
	return ObservedResource{
		ID:         group + "/" + target.kind + "/" + idNamespace + "/" + object.GetName(),
		APIVersion: target.apiVersion, Kind: target.kind, Name: object.GetName(), Namespace: namespace,
		UID: string(object.GetUID()), ResourceVersion: object.GetResourceVersion(), Generation: object.GetGeneration(),
		ObservedAt: observedAt, Source: "cluster", Context: contextName, Raw: json.RawMessage(raw),
	}, true, nil
}

func gvrKey(gvr schema.GroupVersionResource) string {
	if gvr.Group == "" {
		return gvr.Version + "/" + gvr.Resource
	}
	return gvr.Group + "/" + gvr.Version + "/" + gvr.Resource
}

func discoverTargets(lists []*metav1.APIResourceList) []resourceTarget {
	allowed := make(map[string]allowedResource, len(resourceAllowlist))
	for _, resource := range resourceAllowlist {
		apiVersion := resource.version
		if resource.group != "" {
			apiVersion = resource.group + "/" + resource.version
		}
		allowed[apiVersion+"\x00"+resource.kind+"\x00"+resource.resource] = resource
	}
	targets := []resourceTarget{}
	seen := map[string]bool{}
	for _, list := range lists {
		if list == nil {
			continue
		}
		for _, resource := range list.APIResources {
			allowedResource, found := allowed[list.GroupVersion+"\x00"+resource.Kind+"\x00"+resource.Name]
			if !found || !supportsList(resource.Verbs) {
				continue
			}
			key := gvrKey(schema.GroupVersionResource{Group: allowedResource.group, Version: allowedResource.version, Resource: allowedResource.resource})
			if seen[key] {
				continue
			}
			seen[key] = true
			targets = append(targets, resourceTarget{
				gvr:        schema.GroupVersionResource{Group: allowedResource.group, Version: allowedResource.version, Resource: allowedResource.resource},
				apiVersion: list.GroupVersion, kind: allowedResource.kind, namespaced: resource.Namespaced,
			})
		}
	}
	sort.Slice(targets, func(i, j int) bool {
		left := targets[i].apiVersion + "/" + targets[i].kind
		right := targets[j].apiVersion + "/" + targets[j].kind
		return left < right
	})
	return targets
}

func supportsList(verbs metav1.Verbs) bool {
	for _, verb := range verbs {
		if verb == "list" {
			return true
		}
	}
	return false
}

func clusterReadError(err error) *Error {
	switch {
	case errors.Is(err, context.Canceled):
		return retryableFailure("REQUEST_CANCELLED", "cluster collection was cancelled")
	case errors.Is(err, context.DeadlineExceeded), apierrors.IsTimeout(err), apierrors.IsServerTimeout(err), apierrors.IsTooManyRequests(err):
		return retryableFailure("CLUSTER_UNAVAILABLE", "cluster did not respond within the collection deadline")
	case apierrors.IsUnauthorized(err), apierrors.IsForbidden(err):
		return failure("CLUSTER_UNAUTHORIZED", "cluster credentials were not accepted for discovery")
	case errors.Is(err, errCloudExecTimeout):
		return retryableFailure("CLOUD_EXEC_TIMEOUT", "cloud credential plugin exceeded its execution deadline")
	case errors.Is(err, errCloudExec):
		return failure("CLOUD_EXEC_FAILED", "cloud credential plugin failed safely")
	case errors.Is(err, errResponseTooLarge):
		return failure("RESPONSE_TOO_LARGE", "cluster response exceeds the transport size limit")
	case errors.Is(err, errRedirectBlocked):
		return failure("UNSAFE_CLUSTER_RESPONSE", "cluster attempted a redirected connection")
	default:
		return retryableFailure("CLUSTER_UNAVAILABLE", "cluster could not be read safely")
	}
}
