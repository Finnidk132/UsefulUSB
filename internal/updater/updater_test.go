package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/Finnidk132/UsefulUSB/internal/portable"
	"github.com/Finnidk132/UsefulUSB/internal/version"
)

func TestCompareSemver(t *testing.T) {
	if version.CompareSemver("1.0.0", "1.0.0") != 0 {
		t.Fatal("expected equal")
	}
	if version.CompareSemver("v1.2.0", "1.1.9") != 1 {
		t.Fatal("expected 1.2.0 > 1.1.9")
	}
	if version.CompareSemver("1.0.0", "v2.0.0") != -1 {
		t.Fatal("expected 1.0.0 < 2.0.0")
	}
}

func TestUpdaterCheckAndVerifySHA256(t *testing.T) {
	fakeExe := []byte("MZ-fake-usefulusb-v9.9.9-binary")
	sum := sha256.Sum256(fakeExe)
	goodHash := hex.EncodeToString(sum[:])

	var srvURL string
	badChecksum := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/Finnidk132/UsefulUSB/releases/latest":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v9.9.9",
				"name":     "UsefulUSB v9.9.9",
				"body":     "Neue Tools!",
				"assets": []map[string]string{
					{"name": "UsefulUSB.exe", "browser_download_url": srvURL + "/UsefulUSB.exe"},
					{"name": "checksums.txt", "browser_download_url": srvURL + "/checksums.txt"},
					{"name": "catalog.json", "browser_download_url": srvURL + "/catalog.json"},
				},
			})
		case "/UsefulUSB.exe":
			_, _ = w.Write(fakeExe)
		case "/checksums.txt":
			h := goodHash
			if badChecksum {
				h = "0000000000000000000000000000000000000000000000000000000000000000"
			}
			_, _ = fmt.Fprintf(w, "%s  UsefulUSB.exe\n", h)
		case "/catalog.json":
			_, _ = w.Write([]byte(`{"schemaVersion":1,"apps":[{"id":"demo","name":"Demo"}]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	root := t.TempDir()
	paths := portable.ResolvePathsAt(root)
	_ = paths.EnsureDirs()
	cs, _ := portable.NewConfigStore(paths.ConfigPath)
	u := New(paths, cs, nil)
	u.apiBase = srv.URL
	u.rawBase = srv.URL

	info, err := u.Check()
	if err != nil {
		t.Fatalf("Check failed: %v", err)
	}
	if !info.Available || info.LatestVersion != "9.9.9" {
		t.Fatalf("expected update 9.9.9 available, got %+v", info)
	}

	// Bad checksum must fail and remove .new
	badChecksum = true
	if err := u.DownloadAndApply(info); err == nil {
		t.Fatal("expected error on bad SHA-256")
	}
	if _, err := os.Stat(paths.ExePath + ".new"); !os.IsNotExist(err) {
		t.Fatal("expected .new file to be deleted on checksum mismatch")
	}

	// Good checksum must succeed and refresh catalog
	badChecksum = false
	if err := u.DownloadAndApply(info); err != nil {
		t.Fatalf("DownloadAndApply failed: %v", err)
	}
	if _, err := os.Stat(paths.ExePath + ".new"); err != nil {
		t.Fatal("expected staged .new binary")
	}
	if _, err := os.Stat(paths.CatalogCachePath); err != nil {
		t.Fatal("expected refreshed catalog_cache.json")
	}
}
