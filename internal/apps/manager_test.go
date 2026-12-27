package apps

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/Finnidk132/UsefulUSB/internal/portable"
)

func TestPortableAppInstallAndSecurity(t *testing.T) {
	// Build a valid test ZIP
	var zipBuf bytes.Buffer
	zw := zip.NewWriter(&zipBuf)
	f, _ := zw.Create("sub/demo.exe")
	_, _ = f.Write([]byte("MZ-demo"))
	_ = zw.Close()

	// Build a malicious zip-slip ZIP
	var badZip bytes.Buffer
	bzw := zip.NewWriter(&badZip)
	bf, _ := bzw.Create("../escape.txt")
	_, _ = bf.Write([]byte("pwned"))
	_ = bzw.Close()

	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/demo.zip":
			_, _ = w.Write(zipBuf.Bytes())
		case "/demo.exe":
			_, _ = w.Write([]byte("MZ-direct"))
		case "/bad.zip":
			_, _ = w.Write(badZip.Bytes())
		case "/repos/test/tool/releases/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v2.0.0",
				"assets": []map[string]string{
					{"name": "tool-win-x64.zip", "browser_download_url": srvURL + "/demo.zip"},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	root := t.TempDir()
	paths := portable.ResolvePathsAt(root)
	_ = paths.EnsureDirs()
	cs, err := portable.NewConfigStore(paths.ConfigPath)
	if err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(paths, cs)
	mgr.apiBase = srv.URL

	// GitHub release ZIP install
	if err := mgr.InstallSync(CatalogApp{
		ID: "tool", Name: "Tool", Source: "github_release",
		Repo: "test/tool", AssetRegex: `^tool-win-x64\.zip$`,
		ExeName: "demo.exe", Archive: "zip",
	}); err != nil {
		t.Fatalf("InstallSync github zip failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(paths.AppsDir, "tool", "sub", "demo.exe")); err != nil {
		t.Fatalf("expected extracted exe: %v", err)
	}

	// Direct EXE install
	if err := mgr.InstallSync(CatalogApp{
		ID: "directapp", Name: "Direct", Source: "direct",
		URL: srv.URL + "/demo.exe", ExeName: "direct.exe", Archive: "exe",
	}); err != nil {
		t.Fatalf("InstallSync direct exe failed: %v", err)
	}

	// Zip-slip must fail
	if err := mgr.InstallSync(CatalogApp{
		ID: "evil", Name: "Evil", Source: "direct",
		URL: srv.URL + "/bad.zip", ExeName: "evil.exe", Archive: "zip",
	}); err == nil {
		t.Fatalf("expected zip-slip error")
	}

	// Custom app with relative path conversion
	custExe := filepath.Join(paths.AppsDir, "directapp", "direct.exe")
	ca, err := mgr.AddCustomApp("Mein Tool", custExe, "Test", "Desc")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.IsAbs(ca.ExePath) {
		t.Fatalf("expected relative path inside stick root, got %s", ca.ExePath)
	}

	// Uninstall
	if err := mgr.Uninstall("tool"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(paths.AppsDir, "tool")); !os.IsNotExist(err) {
		t.Fatalf("expected uninstalled dir to be removed")
	}
}
