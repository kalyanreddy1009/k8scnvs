// SPDX-License-Identifier: AGPL-3.0-only
package cluster

import (
	"context"
	"strings"
	"testing"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
)

func TestListContextsUsesOnlyVirtualKubeconfig(t *testing.T) {
	config := safeConfig()
	config.Contexts["z-last"] = &clientcmdapi.Context{Cluster: "cluster", AuthInfo: "user"}
	config.CurrentContext = "z-last"
	raw := writeConfig(t, config)

	contexts, err := ListContexts(raw)
	if err != nil {
		t.Fatalf("ListContexts returned %s: %s", err.Code, err.Message)
	}
	if len(contexts) != 2 || contexts[0].Name != "selected" || contexts[1].Name != "z-last" {
		t.Fatalf("contexts are not deterministic: %+v", contexts)
	}
	if contexts[0].Cluster != "cluster" || contexts[0].Namespace != "team-a" {
		t.Fatalf("context fields were not preserved: %+v", contexts[0])
	}
}

func TestHostileKubeconfigsAreRejectedWithoutLeaks(t *testing.T) {
	const canary = "HOST-CREDENTIAL-CANARY-9f27"
	tests := []struct {
		name   string
		mutate func(*clientcmdapi.Config)
	}{
		{name: "exec", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].Exec = &clientcmdapi.ExecConfig{Command: canary} }},
		{name: "auth provider", mutate: func(c *clientcmdapi.Config) {
			c.AuthInfos["user"].AuthProvider = &clientcmdapi.AuthProviderConfig{Name: canary}
		}},
		{name: "impersonated user", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].Impersonate = canary }},
		{name: "impersonated uid", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].ImpersonateUID = canary }},
		{name: "impersonated groups", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].ImpersonateGroups = []string{canary} }},
		{name: "impersonated extras", mutate: func(c *clientcmdapi.Config) {
			c.AuthInfos["user"].ImpersonateUserExtra = map[string][]string{"x": {canary}}
		}},
		{name: "proxy", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].ProxyURL = "https://" + canary }},
		{name: "insecure TLS", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].InsecureSkipTLSVerify = true }},
		{name: "CA host path", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].CertificateAuthority = canary }},
		{name: "certificate host path", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].ClientCertificate = canary }},
		{name: "key host path", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].ClientKey = canary }},
		{name: "token host path", mutate: func(c *clientcmdapi.Config) { c.AuthInfos["user"].TokenFile = canary }},
		{name: "plain HTTP", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].Server = "http://127.0.0.1:6443" }},
		{name: "userinfo", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].Server = "https://" + canary + "@127.0.0.1:6443" }},
		{name: "query", mutate: func(c *clientcmdapi.Config) {
			c.Clusters["cluster"].Server = "https://127.0.0.1:6443/?credential=" + canary
		}},
		{name: "fragment", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].Server = "https://127.0.0.1:6443/#" + canary }},
		{name: "missing host", mutate: func(c *clientcmdapi.Config) { c.Clusters["cluster"].Server = "https://" }},
		{name: "unknown cluster", mutate: func(c *clientcmdapi.Config) { c.Contexts["selected"].Cluster = canary }},
		{name: "unknown user", mutate: func(c *clientcmdapi.Config) { c.Contexts["selected"].AuthInfo = canary }},
		{name: "invalid namespace", mutate: func(c *clientcmdapi.Config) { c.Contexts["selected"].Namespace = "not/a/namespace" }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			config := safeConfig()
			test.mutate(config)
			raw := writeConfig(t, config)
			contexts, err := ListContexts(raw)
			if err == nil || contexts != nil {
				t.Fatal("hostile kubeconfig was accepted")
			}
			if err.Code != "INVALID_KUBECONFIG" {
				t.Fatalf("unexpected stable error code %q", err.Code)
			}
			if strings.Contains(err.Message, canary) || strings.Contains(err.Message, raw) {
				t.Fatal("kubeconfig or host credential data escaped in the error")
			}
		})
	}
}

func TestCollectRejectsUnknownContextBeforeNetwork(t *testing.T) {
	raw := writeConfig(t, safeConfig())
	result, err := Collect(context.Background(), raw, "missing", "")
	if err == nil || result != nil || err.Code != "UNKNOWN_CONTEXT" {
		t.Fatalf("unknown context result=%v error=%v", result, err)
	}
}

func safeConfig() *clientcmdapi.Config {
	config := clientcmdapi.NewConfig()
	config.Clusters["cluster"] = &clientcmdapi.Cluster{
		Server:                   "https://127.0.0.1:6443",
		CertificateAuthorityData: []byte("inline CA data"),
	}
	config.AuthInfos["user"] = &clientcmdapi.AuthInfo{Token: "inline token"}
	config.Contexts["selected"] = &clientcmdapi.Context{Cluster: "cluster", AuthInfo: "user", Namespace: "team-a"}
	config.CurrentContext = "selected"
	return config
}

func writeConfig(t *testing.T, config *clientcmdapi.Config) string {
	t.Helper()
	raw, err := clientcmd.Write(*config)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}
