// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
)

const maxKubeconfigBytes = 1 << 20

func ListContexts(kubeconfig string) ([]Context, *Error) {
	config, err := loadAndValidateKubeconfig(kubeconfig)
	if err != nil {
		return nil, err
	}
	return sortedContexts(config), nil
}

func sortedContexts(config *clientcmdapi.Config) []Context {
	contexts := make([]Context, 0, len(config.Contexts))
	for name, context := range config.Contexts {
		contexts = append(contexts, Context{Name: name, Cluster: context.Cluster, Namespace: context.Namespace})
	}
	sort.Slice(contexts, func(i, j int) bool { return contexts[i].Name < contexts[j].Name })
	return contexts
}

func loadAndValidateKubeconfig(kubeconfig string) (*clientcmdapi.Config, *Error) {
	return loadKubeconfig(kubeconfig, false)
}

func loadCloudKubeconfig(kubeconfig string) (*clientcmdapi.Config, *Error) {
	return loadKubeconfig(kubeconfig, true)
}

func loadKubeconfig(kubeconfig string, allowCloudExec bool) (*clientcmdapi.Config, *Error) {
	if len(kubeconfig) == 0 || len(kubeconfig) > maxKubeconfigBytes {
		return nil, failure("INVALID_KUBECONFIG", "kubeconfig is empty or exceeds the size limit")
	}
	config, err := clientcmd.Load([]byte(kubeconfig))
	if err != nil || len(config.Contexts) == 0 {
		return nil, failure("INVALID_KUBECONFIG", "kubeconfig could not be parsed safely")
	}
	for _, cluster := range config.Clusters {
		if cluster == nil || cluster.InsecureSkipTLSVerify || cluster.ProxyURL != "" || cluster.CertificateAuthority != "" || !validServerURL(cluster.Server) {
			return nil, failure("INVALID_KUBECONFIG", "kubeconfig contains an unsafe cluster transport")
		}
	}
	for _, auth := range config.AuthInfos {
		if auth == nil || auth.AuthProvider != nil || auth.ClientCertificate != "" || auth.ClientKey != "" || auth.TokenFile != "" ||
			auth.Impersonate != "" || auth.ImpersonateUID != "" || len(auth.ImpersonateGroups) != 0 || len(auth.ImpersonateUserExtra) != 0 {
			return nil, failure("INVALID_KUBECONFIG", "kubeconfig contains unsupported credentials or impersonation")
		}
		if auth.Exec != nil {
			if !allowCloudExec {
				return nil, failure("INVALID_KUBECONFIG", "kubeconfig contains unsupported credentials or impersonation")
			}
			if !validCloudExecAuth(auth) {
				return nil, cloudExecInvalid()
			}
		}
	}
	for name, context := range config.Contexts {
		if name == "" || context == nil || config.Clusters[context.Cluster] == nil || config.AuthInfos[context.AuthInfo] == nil {
			return nil, failure("INVALID_KUBECONFIG", "kubeconfig contains an unresolved context")
		}
		if context.Namespace != "" && len(validation.IsDNS1123Label(context.Namespace)) != 0 {
			return nil, failure("INVALID_KUBECONFIG", "kubeconfig contains an invalid namespace")
		}
	}
	if config.CurrentContext != "" && config.Contexts[config.CurrentContext] == nil {
		return nil, failure("INVALID_KUBECONFIG", "kubeconfig current context is unresolved")
	}
	return config, nil
}

func normalizedServerURL(server string) (string, *url.URL, bool) {
	parsed, err := url.Parse(server)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || parsed.Opaque != "" ||
		parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || parsed.RawFragment != "" {
		return "", nil, false
	}
	parsed.Host = strings.ToLower(parsed.Host)
	if parsed.Port() == "443" {
		parsed.Host = strings.TrimSuffix(parsed.Host, ":443")
	}
	return parsed.String(), parsed, true
}

func validServerURL(server string) bool {
	_, _, valid := normalizedServerURL(server)
	return valid
}

func restConfigFor(config *clientcmdapi.Config, contextName string, timeout time.Duration) (*rest.Config, *url.URL, *Error) {
	return restConfigForCloud(config, contextName, timeout, nil, defaultCloudExecRuntime())
}

func restConfigForCloud(config *clientcmdapi.Config, contextName string, timeout time.Duration, confirmation *CloudExecPlan, runtimeOptions *cloudExecRuntime) (*rest.Config, *url.URL, *Error) {
	context := config.Contexts[contextName]
	if context == nil {
		return nil, nil, failure("UNKNOWN_CONTEXT", "requested kubeconfig context does not exist")
	}
	cluster := config.Clusters[context.Cluster]
	auth := config.AuthInfos[context.AuthInfo]
	normalizedServer, serverURL, validServer := normalizedServerURL(cluster.Server)
	if !validServer {
		return nil, nil, failure("INVALID_KUBECONFIG", "kubeconfig contains an unsafe cluster transport")
	}
	restConfig := &rest.Config{
		Host:               normalizedServer,
		Timeout:            timeout,
		UserAgent:          "k8scnvs-cluster-helper/1",
		QPS:                20,
		Burst:              40,
		WarningHandler:     rest.NoWarnings{},
		BearerToken:        auth.Token,
		Username:           auth.Username,
		Password:           auth.Password,
		DisableCompression: cluster.DisableCompression,
		TLSClientConfig: rest.TLSClientConfig{
			ServerName: cluster.TLSServerName,
			CAData:     append([]byte(nil), cluster.CertificateAuthorityData...),
			CertData:   append([]byte(nil), auth.ClientCertificateData...),
			KeyData:    append([]byte(nil), auth.ClientKeyData...),
		},
		Proxy: func(*http.Request) (*url.URL, error) { return nil, nil },
	}
	if auth.Exec != nil {
		if confirmation == nil {
			return nil, nil, failure("CLOUD_EXEC_REQUIRED", "exact cloud exec command confirmation is required")
		}
		plan, planErr := resolveCloudExecPlan(auth.Exec, contextName, cluster.Server, runtimeOptions)
		if planErr != nil {
			return nil, nil, planErr
		}
		if !cloudExecPlansEqual(plan, *confirmation) {
			return nil, nil, failure("CLOUD_EXEC_REQUIRED", "cloud exec confirmation does not match this connection")
		}
		source := newCloudExecTokenSource(plan, runtimeOptions)
		restConfig.WrapTransport = func(base http.RoundTripper) http.RoundTripper {
			return &cloudExecTransport{base: base, source: source}
		}
	} else if confirmation != nil {
		return nil, nil, failure("CLOUD_EXEC_REQUIRED", "cloud exec confirmation does not match this connection")
	}
	return restConfig, serverURL, nil
}
