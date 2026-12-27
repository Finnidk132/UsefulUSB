package main

import (
	"encoding/base64"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/Finnidk132/UsefulUSB/internal/version"
)

func mustRead(path string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		panic(fmt.Errorf("read %s: %w", path, err))
	}
	return string(b)
}

func main() {
	ver := flag.String("version", version.Version, "App version")
	outPath := flag.String("out", "dist/UsefulUSB.html", "Output HTML path")
	flag.Parse()

	tpl := mustRead("zeroexe/template.html")
	css := mustRead("internal/web/static/styles.css")
	cryptoJS := mustRead("zeroexe/crypto.js")
	qrJS := mustRead("zeroexe/qr.js")
	gamesJS := mustRead("internal/web/static/games.js")
	appJS := mustRead("zeroexe/app.js")
	catalogJSON := strings.TrimSpace(mustRead("internal/apps/catalog.json"))

	favRaw, err := os.ReadFile("internal/web/static/favicon.png")
	if err != nil {
		panic(err)
	}
	favURI := "data:image/png;base64," + base64.StdEncoding.EncodeToString(favRaw)

	replacer := strings.NewReplacer(
		"__VERSION__", *ver,
		"__REPO__", version.Repo,
		"__FAVICON_DATA_URI__", favURI,
		"__STYLES_CSS__", css,
		"__CATALOG_JSON__", catalogJSON,
		"__CRYPTO_JS__", cryptoJS,
		"__QR_JS__", qrJS,
		"__GAMES_JS__", gamesJS,
		"__APP_JS__", appJS,
	)
	html := replacer.Replace(tpl)

	if err := os.MkdirAll(filepath.Dir(*outPath), 0o755); err != nil {
		panic(err)
	}
	if err := os.WriteFile(*outPath, []byte(html), 0o644); err != nil {
		panic(err)
	}
	fmt.Printf("Bundled %s (%.1f KB, v%s)\n", *outPath, float64(len(html))/1024.0, *ver)
}
