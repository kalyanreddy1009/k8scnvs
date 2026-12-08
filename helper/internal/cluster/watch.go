package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/validation"
	watchapi "k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"
)

const (
	MaxWatchEventBytes         = 1 << 20
	defaultWatchTimeoutSeconds = int64(30)
	defaultReconnectBackoff    = 100 * time.Millisecond
	maxReconnectAttempts       = 3
)

type WatchRequest struct {
	Kubeconfig            string
	Context               string
	Namespace             string
	ResourceVersions      map[string]string
	CloudExecConfirmation *CloudExecPlan
}

type WatchEvent struct {
	JobID           string              `json:"jobId,omitempty"`
	Type            string              `json:"type"`
	GVR             string              `json:"gvr,omitempty"`
	ResourceVersion string              `json:"resourceVersion,omitempty"`
	Chunk           int                 `json:"chunk,omitempty"`
	Complete        *bool               `json:"complete,omitempty"`
	ObservedAt      string              `json:"observedAt"`
	Resource        *ObservedResource   `json:"resource,omitempty"`
	Resources       *[]ObservedResource `json:"resources,omitempty"`
	Status          string              `json:"status,omitempty"`
	Error           *Error              `json:"error,omitempty"`
}

type watchOptions struct {
	requestTimeout   time.Duration
	timeoutSeconds   int64
	reconnectBackoff time.Duration
	wrapTransport    func(http.RoundTripper) http.RoundTripper
	cloudExecRuntime *cloudExecRuntime
}

type watchTarget struct {
	resourceTarget
	key             string
	namespace       string
	resourceVersion string
}

type watchTargetResult struct {
	key string
	err *Error
}

type watchEmitter struct {
	ctx      context.Context
	cancel   context.CancelFunc
	consumer func(WatchEvent) bool
	mu       sync.Mutex
}

func (emitter *watchEmitter) emit(event WatchEvent) bool {
	emitter.mu.Lock()
	defer emitter.mu.Unlock()
	return emitter.emitLocked(event)
}

func (emitter *watchEmitter) emitRelist(events []WatchEvent) bool {
	emitter.mu.Lock()
	defer emitter.mu.Unlock()
	for _, event := range events {
		if !emitter.emitLocked(event) {
			return false
		}
	}
	return true
}

func (emitter *watchEmitter) emitLocked(event WatchEvent) bool {
	if emitter.ctx.Err() != nil {
		return false
	}
	if !emitter.consumer(event) {
		emitter.cancel()
		return false
	}
	return true
}

func ValidateWatchResourceVersions(resourceVersions map[string]string) *Error {
	return validateWatchResourceVersions(resourceVersions)
}

func validateWatchResourceVersions(resourceVersions map[string]string) *Error {
	if resourceVersions == nil {
		return failure("INVALID_REQUEST", "watch resourceVersions must be a JSON object")
	}
	for key, resourceVersion := range resourceVersions {
		if _, ok := parseWatchGVRKey(key); !ok || !validNumericResourceVersion(resourceVersion) {
			return failure("INVALID_REQUEST", "watch resourceVersions contain an invalid or unsupported resource type/version")
		}
	}
	return nil
}

func parseWatchGVRKey(key string) (schema.GroupVersionResource, bool) {
	parts := strings.Split(key, "/")
	var gvr schema.GroupVersionResource
	switch len(parts) {
	case 2:
		gvr = schema.GroupVersionResource{Version: parts[0], Resource: parts[1]}
	case 3:
		gvr = schema.GroupVersionResource{Group: parts[0], Version: parts[1], Resource: parts[2]}
	default:
		return schema.GroupVersionResource{}, false
	}
	if gvr.Version == "" || gvr.Resource == "" || !allowedResourceVersion(gvr.Group, gvr.Version, gvr.Resource) {
		return schema.GroupVersionResource{}, false
	}
	return gvr, true
}

func validNumericResourceVersion(resourceVersion string) bool {
	value, err := strconv.ParseUint(resourceVersion, 10, 64)
	return err == nil && strconv.FormatUint(value, 10) == resourceVersion
}

func Watch(ctx context.Context, request WatchRequest, emit func(WatchEvent) bool) *Error {
	return watch(ctx, request, watchOptions{}, emit)
}

func watch(ctx context.Context, request WatchRequest, options watchOptions, emit func(WatchEvent) bool) *Error {
	if validationErr := validateWatchResourceVersions(request.ResourceVersions); validationErr != nil {
		return validationErr
	}
	if request.Context == "" || emit == nil {
		return failure("INVALID_REQUEST", "watch context and event consumer are required")
	}
	if request.Namespace != "" && len(validation.IsDNS1123Label(request.Namespace)) != 0 {
		return failure("INVALID_NAMESPACE", "requested namespace is invalid")
	}
	config, configErr := loadCloudKubeconfig(request.Kubeconfig)
	if configErr != nil {
		return configErr
	}
	requestTimeout := options.requestTimeout
	if requestTimeout == 0 {
		requestTimeout = defaultRequestTimeout
	}
	runtimeOptions := options.cloudExecRuntime
	if runtimeOptions == nil {
		runtimeOptions = defaultCloudExecRuntime()
	}
	restConfig, serverURL, configErr := restConfigForCloud(config, request.Context, 0, request.CloudExecConfirmation, runtimeOptions)
	if configErr != nil {
		return configErr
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
		return failure("INVALID_KUBECONFIG", "inline kubeconfig credentials are invalid")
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
		return failure("INVALID_KUBECONFIG", "cluster discovery client could not be initialized")
	}
	dynamicClient, err := dynamic.NewForConfigAndClient(restConfig, httpClient)
	if err != nil {
		return failure("INVALID_KUBECONFIG", "cluster read client could not be initialized")
	}
	setupCtx, cancelSetup := context.WithTimeout(ctx, requestTimeout)
	_, resourceLists, discoveryErr := discoveryClient.ServerGroupsAndResourcesWithContext(setupCtx)
	cancelSetup()
	if discoveryErr != nil && len(resourceLists) == 0 {
		return clusterWatchError(discoveryErr)
	}
	selectedNamespace := request.Namespace
	if selectedNamespace == "" {
		selectedNamespace = config.Contexts[request.Context].Namespace
	}
	discovered := discoverTargets(resourceLists)
	byKey := make(map[string]resourceTarget, len(discovered))
	for _, target := range discovered {
		byKey[gvrKey(target.gvr)] = target
	}
	targets := []watchTarget{}
	if len(request.ResourceVersions) == 0 {
		for _, target := range discovered {
			if supportsWatch(target, resourceLists) {
				targets = append(targets, watchTarget{resourceTarget: target, key: gvrKey(target.gvr), namespace: namespaceForTarget(target, selectedNamespace), resourceVersion: "0"})
			}
		}
	} else {
		keys := make([]string, 0, len(request.ResourceVersions))
		for key := range request.ResourceVersions {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			target, found := byKey[key]
			if !found || !supportsWatch(target, resourceLists) {
				return failure("INVALID_REQUEST", "watch resourceVersions contain a resource type that is not watchable")
			}
			targets = append(targets, watchTarget{resourceTarget: target, key: key, namespace: namespaceForTarget(target, selectedNamespace), resourceVersion: request.ResourceVersions[key]})
		}
	}
	if len(targets) == 0 {
		return failure("RESOURCE_UNAVAILABLE", "no allowlisted resources are available to watch")
	}
	timeoutSeconds := options.timeoutSeconds
	if timeoutSeconds == 0 {
		timeoutSeconds = defaultWatchTimeoutSeconds
	}
	if timeoutSeconds < 3 {
		return failure("INVALID_REQUEST", "watch timeout is invalid")
	}
	backoff := options.reconnectBackoff
	if backoff == 0 {
		backoff = defaultReconnectBackoff
	}
	watchCtx, cancelWatches := context.WithCancel(ctx)
	defer cancelWatches()
	emitter := &watchEmitter{ctx: watchCtx, cancel: cancelWatches, consumer: emit}
	results := make(chan watchTargetResult, len(targets))
	for _, target := range targets {
		go func() {
			results <- watchTargetResult{key: target.key, err: runWatchTarget(watchCtx, dynamicClient, target, request.Context, timeoutSeconds, backoff, requestTimeout, emitter)}
		}()
	}
	var firstErr *Error
	for range targets {
		result := <-results
		if result.err == nil {
			continue
		}
		if len(targets) == 1 {
			firstErr = result.err
			continue
		}
		emitter.emit(WatchEvent{Type: string(watchapi.Error), GVR: result.key, ObservedAt: observedNow(), Error: result.err})
	}
	return firstErr
}

func namespaceForTarget(target resourceTarget, selectedNamespace string) string {
	if target.namespaced {
		return selectedNamespace
	}
	return ""
}

func supportsWatch(target resourceTarget, lists []*metav1.APIResourceList) bool {
	for _, list := range lists {
		if list == nil || list.GroupVersion != target.apiVersion {
			continue
		}
		for _, resource := range list.APIResources {
			if resource.Name == target.gvr.Resource && resource.Kind == target.kind {
				for _, verb := range resource.Verbs {
					if verb == "watch" {
						return true
					}
				}
			}
		}
	}
	return false
}

func runWatchTarget(ctx context.Context, client dynamic.Interface, target watchTarget, contextName string, timeoutSeconds int64, backoff, requestTimeout time.Duration, emit *watchEmitter) *Error {
	lastGoodResourceVersion := target.resourceVersion
	reconnectAttempts := 0
	for {
		if ctx.Err() != nil {
			return nil
		}
		initialEvents := lastGoodResourceVersion == "0"
		listOptions := metav1.ListOptions{ResourceVersion: lastGoodResourceVersion, AllowWatchBookmarks: true, TimeoutSeconds: &timeoutSeconds}
		if initialEvents {
			sendInitialEvents := true
			listOptions.SendInitialEvents = &sendInitialEvents
			listOptions.ResourceVersionMatch = metav1.ResourceVersionMatchNotOlderThan
		}
		resourceWatch, err := client.Resource(target.gvr).Namespace(target.namespace).Watch(ctx, listOptions)
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			if isResourceExpired(err) {
				newResourceVersion, relistErr := relistWatchTarget(ctx, client, target, contextName, requestTimeout, emit)
				if relistErr != nil {
					return relistErr
				}
				lastGoodResourceVersion = newResourceVersion
				reconnectAttempts = 0
				continue
			}
			if !retryableWatchError(err) {
				return clusterWatchError(err)
			}
			reconnectAttempts++
			if reconnectAttempts > maxReconnectAttempts {
				return clusterWatchError(err)
			}
			if !emitReconnect(target.key, lastGoodResourceVersion, reconnectAttempts, emit.emit) || !waitReconnect(ctx, backoff, reconnectAttempts) {
				return nil
			}
			continue
		}
		relist := false
		var terminalErr *Error
		for {
			event, ok := <-resourceWatch.ResultChan()
			if !ok {
				break
			}
			switch event.Type {
			case watchapi.Added, watchapi.Modified, watchapi.Deleted:
				object, ok := event.Object.(*unstructured.Unstructured)
				if !ok {
					terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an unexpected object type")
					break
				}
				resourceVersion := object.GetResourceVersion()
				if !validNumericResourceVersion(resourceVersion) {
					terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an invalid resourceVersion")
					break
				}
				if !initialEvents {
					comparison, compareErr := compareWatchResourceVersions(resourceVersion, lastGoodResourceVersion)
					if compareErr != nil {
						terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an invalid resourceVersion")
						break
					}
					if comparison <= 0 {
						continue
					}
				}
				observedAt := observedNow()
				resource, matches, observeErr := observeResource(target.resourceTarget, object, contextName, observedAt)
				if observeErr != nil {
					terminalErr = failure("WATCH_ENCODING_FAILED", "a watched object could not be encoded safely")
					break
				}
				if !matches {
					terminalErr = failure("WATCH_PROTOCOL_ERROR", "a watched object did not match its requested resource type")
					break
				}
				if !initialEvents {
					lastGoodResourceVersion = resourceVersion
					reconnectAttempts = 0
				}
				if !emit.emit(WatchEvent{Type: string(event.Type), GVR: target.key, ResourceVersion: resourceVersion, ObservedAt: observedAt, Resource: &resource}) {
					resourceWatch.Stop()
					return nil
				}
			case watchapi.Bookmark:
				accessor, accessorErr := meta.Accessor(event.Object)
				if accessorErr != nil {
					terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an invalid bookmark")
					break
				}
				resourceVersion := accessor.GetResourceVersion()
				if !validNumericResourceVersion(resourceVersion) {
					terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an invalid bookmark resourceVersion")
					break
				}
				if initialEvents && accessor.GetAnnotations()[metav1.InitialEventsAnnotationKey] != "true" {
					continue
				}
				if !initialEvents {
					comparison, compareErr := compareWatchResourceVersions(resourceVersion, lastGoodResourceVersion)
					if compareErr != nil {
						terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an invalid bookmark resourceVersion")
						break
					}
					if comparison <= 0 {
						continue
					}
				}
				initialEvents = false
				lastGoodResourceVersion = resourceVersion
				reconnectAttempts = 0
				if !emit.emit(WatchEvent{Type: string(watchapi.Bookmark), GVR: target.key, ResourceVersion: resourceVersion, ObservedAt: observedNow()}) {
					resourceWatch.Stop()
					return nil
				}
			case watchapi.Error:
				watchErr := apierrors.FromObject(event.Object)
				if isResourceExpired(watchErr) {
					relist = true
					break
				}
				if !retryableWatchError(watchErr) {
					terminalErr = clusterWatchError(watchErr)
					break
				}
			default:
				terminalErr = failure("WATCH_PROTOCOL_ERROR", "cluster watch returned an unknown event type")
			}
			if terminalErr != nil || relist {
				break
			}
		}
		resourceWatch.Stop()
		if terminalErr != nil {
			return terminalErr
		}
		if ctx.Err() != nil {
			return nil
		}
		if relist {
			newResourceVersion, relistErr := relistWatchTarget(ctx, client, target, contextName, requestTimeout, emit)
			if relistErr != nil {
				return relistErr
			}
			lastGoodResourceVersion = newResourceVersion
			reconnectAttempts = 0
			continue
		}
		reconnectAttempts++
		if reconnectAttempts > maxReconnectAttempts {
			return retryableFailure("CLUSTER_UNAVAILABLE", "cluster watch closed repeatedly")
		}
		if !emitReconnect(target.key, lastGoodResourceVersion, reconnectAttempts, emit.emit) || !waitReconnect(ctx, backoff, reconnectAttempts) {
			return nil
		}
	}
}

func compareWatchResourceVersions(left, right string) (int, error) {
	if !validNumericResourceVersion(left) || !validNumericResourceVersion(right) {
		return 0, errors.New("invalid numeric resourceVersion")
	}
	leftValue, _ := strconv.ParseUint(left, 10, 64)
	rightValue, _ := strconv.ParseUint(right, 10, 64)
	switch {
	case leftValue < rightValue:
		return -1, nil
	case leftValue > rightValue:
		return 1, nil
	default:
		return 0, nil
	}
}

func relistWatchTarget(ctx context.Context, client dynamic.Interface, target watchTarget, contextName string, requestTimeout time.Duration, emit *watchEmitter) (string, *Error) {
	relistCtx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	resources := make([]ObservedResource, 0)
	continueToken := ""
	resourceVersion := ""
	rawBytes := 0
	for {
		list, err := client.Resource(target.gvr).Namespace(target.namespace).List(relistCtx, metav1.ListOptions{Limit: DefaultPageSize, Continue: continueToken})
		if err != nil {
			return "", clusterWatchError(err)
		}
		if !validNumericResourceVersion(list.GetResourceVersion()) {
			return "", failure("WATCH_PROTOCOL_ERROR", "cluster relist returned an invalid resourceVersion")
		}
		resourceVersion = list.GetResourceVersion()
		observedAt := observedNow()
		for index := range list.Items {
			resource, matches, observeErr := observeResource(target.resourceTarget, &list.Items[index], contextName, observedAt)
			if observeErr != nil {
				return "", failure("WATCH_ENCODING_FAILED", "a relisted object could not be encoded safely")
			}
			if !matches {
				return "", failure("WATCH_PROTOCOL_ERROR", "a relisted object did not match its requested resource type")
			}
			rawBytes += len(resource.Raw)
			if rawBytes > maxCollectedRawBytes || len(resources) >= MaxObjects {
				return "", failure("RESPONSE_TOO_LARGE", "cluster relist exceeds the bounded snapshot size limit")
			}
			resources = append(resources, resource)
		}
		continueToken = list.GetContinue()
		if continueToken == "" {
			break
		}
	}
	events, eventsErr := buildRelistEvents(relistCtx, target.key, resourceVersion, resources)
	if eventsErr != nil {
		return "", eventsErr
	}
	if !emit.emitRelist(events) {
		return "", nil
	}
	return resourceVersion, nil
}

func buildRelistEvents(ctx context.Context, key, resourceVersion string, resources []ObservedResource) ([]WatchEvent, *Error) {
	if err := ctx.Err(); err != nil {
		return nil, clusterWatchError(err)
	}
	observedAt := observedNow()
	empty := []ObservedResource{}
	baseEnvelopeSize, err := relistEventSize(newRelistEvent(key, resourceVersion, 1, observedAt, empty))
	if err != nil {
		return nil, failure("WATCH_ENCODING_FAILED", "a relist chunk could not be encoded safely")
	}
	events := []WatchEvent{}
	current := empty
	currentBytes := 0
	finalize := func() *Error {
		if err := ctx.Err(); err != nil {
			return clusterWatchError(err)
		}
		event := newRelistEvent(key, resourceVersion, len(events)+1, observedAt, current)
		fits, marshalErr := relistEventFits(event)
		if marshalErr != nil {
			return failure("WATCH_ENCODING_FAILED", "a relist chunk could not be encoded safely")
		}
		if !fits {
			return failure("RESPONSE_TOO_LARGE", "a relisted object exceeds the 1 MiB event size limit")
		}
		events = append(events, event)
		current = nil
		currentBytes = 0
		return nil
	}
	for index := range resources {
		if err := ctx.Err(); err != nil {
			return nil, clusterWatchError(err)
		}
		encoded, marshalErr := json.Marshal(resources[index])
		if marshalErr != nil {
			return nil, failure("WATCH_ENCODING_FAILED", "a relist chunk could not be encoded safely")
		}
		for {
			additionalBytes := len(encoded)
			if len(current) > 0 {
				additionalBytes++
			}
			chunk := len(events) + 1
			envelopeSize := baseEnvelopeSize + len(strconv.Itoa(chunk)) - 1
			if envelopeSize+currentBytes+additionalBytes <= MaxWatchEventBytes {
				current = append(current, resources[index])
				currentBytes += additionalBytes
				break
			}
			if len(current) == 0 {
				return nil, failure("RESPONSE_TOO_LARGE", "a relisted object exceeds the 1 MiB event size limit")
			}
			if buildErr := finalize(); buildErr != nil {
				return nil, buildErr
			}
		}
	}
	if len(current) > 0 || len(events) == 0 {
		if buildErr := finalize(); buildErr != nil {
			return nil, buildErr
		}
	}
	complete := true
	events[len(events)-1].Complete = &complete
	return events, nil
}

func newRelistEvent(key, resourceVersion string, chunk int, observedAt string, resources []ObservedResource) WatchEvent {
	complete := false
	return WatchEvent{Type: "RELIST", GVR: key, ResourceVersion: resourceVersion, Chunk: chunk, Complete: &complete, ObservedAt: observedAt, Resources: &resources}
}

func relistEventFits(event WatchEvent) (bool, error) {
	size, err := relistEventSize(event)
	return size <= MaxWatchEventBytes, err
}

func relistEventSize(event WatchEvent) (int, error) {
	event.JobID = strings.Repeat("j", 128)
	body, err := json.Marshal(event)
	return len(body) + 1, err
}

func emitReconnect(key, resourceVersion string, attempt int, emit func(WatchEvent) bool) bool {
	return emit(WatchEvent{Type: "RECONNECT", GVR: key, ResourceVersion: resourceVersion, ObservedAt: observedNow(), Status: "watch unavailable; reconnect attempt " + strconv.Itoa(attempt) + " of " + strconv.Itoa(maxReconnectAttempts)})
}

func waitReconnect(ctx context.Context, backoff time.Duration, attempt int) bool {
	duration := backoff << min(attempt-1, 3)
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func retryableWatchError(err error) bool {
	return !apierrors.IsUnauthorized(err) && !apierrors.IsForbidden(err) && !apierrors.IsInvalid(err) && !apierrors.IsBadRequest(err) && !apierrors.IsNotFound(err) && !apierrors.IsMethodNotSupported(err)
}

func isResourceExpired(err error) bool {
	return apierrors.IsResourceExpired(err) || apierrors.IsGone(err)
}

func clusterWatchError(err error) *Error {
	switch {
	case errors.Is(err, context.Canceled):
		return retryableFailure("REQUEST_CANCELLED", "cluster watch was cancelled")
	case errors.Is(err, context.DeadlineExceeded), apierrors.IsTimeout(err), apierrors.IsServerTimeout(err), apierrors.IsTooManyRequests(err):
		return retryableFailure("CLUSTER_UNAVAILABLE", "cluster watch exceeded its deadline")
	case apierrors.IsUnauthorized(err), apierrors.IsForbidden(err):
		return failure("CLUSTER_UNAUTHORIZED", "cluster credentials were not accepted for watch")
	case errors.Is(err, errCloudExecTimeout):
		return retryableFailure("CLOUD_EXEC_TIMEOUT", "cloud credential plugin exceeded its execution deadline")
	case errors.Is(err, errCloudExec):
		return failure("CLOUD_EXEC_FAILED", "cloud credential plugin failed safely")
	case errors.Is(err, errResponseTooLarge):
		return failure("RESPONSE_TOO_LARGE", "cluster watch response exceeds the transport size limit")
	case errors.Is(err, errRedirectBlocked):
		return failure("UNSAFE_CLUSTER_RESPONSE", "cluster attempted a redirected connection")
	default:
		return retryableFailure("CLUSTER_UNAVAILABLE", "cluster watch could not be continued safely")
	}
}

var observedNow = func() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}
