// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/discovery"
)

// boundedDiscovery avoids client-go's unfiltered legacy per-group/version fan-out.
func boundedDiscovery(ctx context.Context, client discovery.DiscoveryInterface) ([]*metav1.APIResourceList, bool, error) {
	restClient := client.RESTClient()
	var versions metav1.APIVersions
	rawVersions, err := restClient.Get().AbsPath("/api").Do(ctx).Raw()
	if err != nil {
		return nil, false, err
	}
	if err := json.Unmarshal(rawVersions, &versions); err != nil {
		return nil, false, err
	}
	var groups metav1.APIGroupList
	rawGroups, err := restClient.Get().AbsPath("/apis").Do(ctx).Raw()
	if err != nil {
		return nil, false, err
	}
	if err := json.Unmarshal(rawGroups, &groups); err != nil {
		return nil, false, err
	}

	allowed := make(map[string]bool, len(resourceAllowlist))
	for _, resource := range resourceAllowlist {
		key := resource.version
		if resource.group != "" {
			key = resource.group + "/" + resource.version
		}
		allowed[key] = true
	}
	paths := []string{}
	for _, version := range versions.Versions {
		if version == "v1" && allowed["v1"] {
			paths = append(paths, "/api/v1")
			break
		}
	}
	groupPaths := []string{}
	seenGroupVersions := map[string]bool{}
	for _, group := range groups.Groups {
		for _, version := range group.Versions {
			key := version.GroupVersion
			if allowed[key] && !seenGroupVersions[key] {
				seenGroupVersions[key] = true
				groupPaths = append(groupPaths, "/apis/"+key)
			}
		}
	}
	sort.Strings(groupPaths)
	paths = append(paths, groupPaths...)

	partial := false
	lists := make([]*metav1.APIResourceList, 0, len(paths))
	for _, requestPath := range paths {
		expectedGroupVersion := strings.TrimPrefix(requestPath, "/api/")
		if expectedGroupVersion == requestPath {
			expectedGroupVersion = strings.TrimPrefix(requestPath, "/apis/")
		}
		raw, err := restClient.Get().AbsPath(requestPath).Do(ctx).Raw()
		if apierrors.IsNotFound(err) || apierrors.IsMethodNotSupported(err) {
			partial = true
			continue
		}
		if err != nil {
			return nil, false, err
		}
		var list metav1.APIResourceList
		if err := json.Unmarshal(raw, &list); err != nil {
			return nil, false, err
		}
		if list.GroupVersion != expectedGroupVersion {
			return nil, false, errors.New("discovery returned a mismatched group version")
		}
		lists = append(lists, &list)
	}
	return lists, partial, nil
}
