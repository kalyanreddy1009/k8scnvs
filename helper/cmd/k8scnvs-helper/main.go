// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"os"

	"k8scnvs.local/helper/internal/app"
)

func main() {
	os.Exit(app.Main(os.Args[1:], os.Stdout, os.Stderr))
}
