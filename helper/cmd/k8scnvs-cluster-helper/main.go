// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"os"

	"k8scnvs.local/helper/internal/clusterapp"
)

func main() {
	os.Exit(clusterapp.Main(os.Args[1:], os.Stdout, os.Stderr))
}
