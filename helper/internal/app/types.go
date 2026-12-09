// SPDX-License-Identifier: AGPL-3.0-only
package app

const (
	helmRenderOperation      = "helm.render"
	kustomizeRenderOperation = "kustomize.render"
	maxFiles                 = 200
	maxFileBytes             = 1 << 20
	maxSourceBytes           = 8 << 20
	maxRenderedBytes         = 8 << 20
	maxRenderedDocuments     = 200
)

type VirtualFile struct {
	Path   string `json:"path"`
	Source string `json:"source"`
}

type HelmOptions struct {
	Root        string   `json:"root"`
	ReleaseName string   `json:"releaseName"`
	Namespace   string   `json:"namespace"`
	KubeVersion string   `json:"kubeVersion"`
	APIVersions []string `json:"apiVersions"`
	ValuesFiles []string `json:"valuesFiles"`
}

type KustomizeOptions struct {
	Root string `json:"root"`
}

type Envelope struct {
	Version   int               `json:"version"`
	JobID     string            `json:"jobId"`
	Operation string            `json:"operation"`
	Files     []VirtualFile     `json:"files"`
	Helm      *HelmOptions      `json:"helm,omitempty"`
	Kustomize *KustomizeOptions `json:"kustomize,omitempty"`
}

type Document struct {
	FileName string `json:"fileName"`
	Source   string `json:"source"`
}

type Warning struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type Provenance struct {
	Tool     string `json:"tool"`
	Version  string `json:"version"`
	Rendered bool   `json:"rendered"`
}

type RenderSuccess struct {
	Documents  []Document `json:"documents"`
	Warnings   []Warning  `json:"warnings"`
	Provenance Provenance `json:"provenance"`
}

type Error struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

type errorResponse struct {
	JobID  string `json:"jobId,omitempty"`
	Status string `json:"status"`
	Error  *Error `json:"error"`
}

type successResponse struct {
	JobID  string `json:"jobId"`
	Status string `json:"status"`
	RenderSuccess
}
