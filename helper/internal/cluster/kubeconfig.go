package cluster

import (
	"net/http"
	"net/url"
	"sort"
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
	contexts := make([]Context, 0, len(config.Contexts))
	for name, context := range config.Contexts {
		contexts = append(contexts, Context{Name: name, Cluster: context.Cluster, Namespace: context.Namespace})
	}
	sort.Slice(contexts, func(i, j int) bool { return contexts[i].Name < contexts[j].Name })
	return contexts, nil
}

func loadAndValidateKubeconfig(kubeconfig string) (*clientcmdapi.Config, *Error) {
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
		if auth == nil || auth.Exec != nil || auth.AuthProvider != nil || auth.ClientCertificate != "" || auth.ClientKey != "" || auth.TokenFile != "" ||
			auth.Impersonate != "" || auth.ImpersonateUID != "" || len(auth.ImpersonateGroups) != 0 || len(auth.ImpersonateUserExtra) != 0 {
			return nil, failure("INVALID_KUBECONFIG", "kubeconfig contains unsupported credentials or impersonation")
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

func validServerURL(server string) bool {
	parsed, err := url.Parse(server)
	return err == nil && parsed.Scheme == "https" && parsed.Host != "" && parsed.User == nil && parsed.Opaque == "" &&
		parsed.RawQuery == "" && !parsed.ForceQuery && parsed.Fragment == "" && parsed.RawFragment == ""
}

func restConfigFor(config *clientcmdapi.Config, contextName string, timeout time.Duration) (*rest.Config, *url.URL, *Error) {
	context := config.Contexts[contextName]
	if context == nil {
		return nil, nil, failure("UNKNOWN_CONTEXT", "requested kubeconfig context does not exist")
	}
	cluster := config.Clusters[context.Cluster]
	auth := config.AuthInfos[context.AuthInfo]
	serverURL, parseErr := url.Parse(cluster.Server)
	if parseErr != nil {
		return nil, nil, failure("INVALID_KUBECONFIG", "kubeconfig contains an unsafe cluster transport")
	}
	restConfig := &rest.Config{
		Host:               cluster.Server,
		Timeout:            timeout,
		UserAgent:          "kubecanvas-cluster-helper/1",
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
	return restConfig, serverURL, nil
}
