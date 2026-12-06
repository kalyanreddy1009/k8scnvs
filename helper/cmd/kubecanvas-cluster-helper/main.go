package main

import (
	"os"

	"kubecanvas.local/helper/internal/clusterapp"
)

func main() {
	os.Exit(clusterapp.Main(os.Args[1:], os.Stdout, os.Stderr))
}
