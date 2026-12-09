// SPDX-License-Identifier: AGPL-3.0-only
package app

import (
	"errors"
	"io"
	"log"
	"net/http"
	"sync"
)

type denyNetworkTransport struct{}

func (denyNetworkTransport) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, errors.New("helper network access is disabled")
}

var disableNetworkOnce sync.Once

func disableHelperNetwork() {
	disableNetworkOnce.Do(func() {
		log.SetOutput(io.Discard)
		transport := denyNetworkTransport{}
		http.DefaultTransport = transport
		http.DefaultClient = &http.Client{Transport: transport}
	})
}
