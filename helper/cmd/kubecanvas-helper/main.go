package main

import (
	"os"

	"kubecanvas.local/helper/internal/app"
)

func main() {
	os.Exit(app.Main(os.Args[1:], os.Stdout, os.Stderr))
}
