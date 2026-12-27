package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"

	"github.com/Finnidk132/UsefulUSB/internal/apps"
	"github.com/Finnidk132/UsefulUSB/internal/crypto"
	"github.com/Finnidk132/UsefulUSB/internal/portable"
	"github.com/Finnidk132/UsefulUSB/internal/updater"
)

func TestServerAuthAndEndpoints(t *testing.T) {
	root := t.TempDir()
	paths := portable.ResolvePathsAt(root)
	if err := paths.EnsureDirs(); err != nil {
		t.Fatal(err)
	}
	cs, err := portable.NewConfigStore(paths.ConfigPath)
	if err != nil {
		t.Fatal(err)
	}
	ns := portable.NewNotesStore(paths.NotesPath)
	vault := crypto.NewVault(paths.VaultPath, paths.VaultDir, 10)
	mgr := apps.NewManager(paths, cs)
	upd := updater.New(paths, cs, nil)

	const tok = "test-session-token-1234567890abcdef"
	srv := New(tok, paths, cs, ns, vault, mgr, upd, nil)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// Unauthenticated request must return 401
	unauthResp, err := http.Get(ts.URL + "/api/dashboard")
	if err != nil {
		t.Fatal(err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 unauthenticated, got %d", unauthResp.StatusCode)
	}

	// Authenticate via /?token=... redirect setting HttpOnly cookie
	jar, _ := cookiejar.New(nil)
	cli := &http.Client{Jar: jar}
	homeResp, err := cli.Get(ts.URL + "/?token=" + tok)
	if err != nil {
		t.Fatal(err)
	}
	homeResp.Body.Close()
	if homeResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 after token redirect, got %d", homeResp.StatusCode)
	}

	doJSON := func(method, path string, body any) (int, []byte) {
		t.Helper()
		var rdr io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rdr = bytes.NewReader(b)
		}
		req, err := http.NewRequest(method, ts.URL+path, rdr)
		if err != nil {
			t.Fatal(err)
		}
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := cli.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		out, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, out
	}

	// Core GET/POST endpoints
	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{"GET", "/api/dashboard", nil},
		{"GET", "/api/sysinfo", nil},
		{"POST", "/api/password/generate", map[string]any{"mode": "random", "length": 16, "lowercase": true, "uppercase": true, "digits": true}},
		{"POST", "/api/qr/svg", map[string]any{"mode": "text", "text": "https://github.com/Finnidk132/UsefulUSB", "ecc": "M", "size": 240}},
		{"POST", "/api/qr/png", map[string]any{"mode": "wifi", "ssid": "Home", "password": "secret", "auth": "WPA", "size": 256}},
		{"POST", "/api/hash/text", map[string]any{"text": "hello", "compare": ""}},
		{"POST", "/api/disk/analyze", map[string]any{"path": root}},
		{"GET", "/api/apps", nil},
		{"GET", "/api/update/status", nil},
	} {
		code, out := doJSON(tc.method, tc.path, tc.body)
		if code != http.StatusOK {
			t.Fatalf("%s %s returned %d: %s", tc.method, tc.path, code, string(out))
		}
	}

	// Notes CRUD
	code, noteRaw := doJSON("POST", "/api/notes", map[string]any{"title": "Test", "content": "Body"})
	if code != 200 {
		t.Fatalf("create note failed: %d", code)
	}
	var note portable.Note
	_ = json.Unmarshal(noteRaw, &note)
	if code, _ := doJSON("GET", "/api/notes", nil); code != 200 {
		t.Fatalf("list notes failed: %d", code)
	}
	if code, _ := doJSON("DELETE", "/api/notes/"+note.ID, nil); code != 200 {
		t.Fatalf("delete note failed: %d", code)
	}

	// Vault lifecycle: init -> upsert -> lock -> 403 while locked -> unlock -> 200
	if code, out := doJSON("POST", "/api/vault/init", map[string]string{"password": "MasterPassword!1"}); code != 200 {
		t.Fatalf("vault init failed: %d %s", code, out)
	}
	if code, out := doJSON("POST", "/api/vault/logins", map[string]string{"title": "GH", "username": "finn", "password": "pw"}); code != 200 {
		t.Fatalf("vault upsert login failed: %d %s", code, out)
	}
	if code, _ := doJSON("POST", "/api/vault/lock", nil); code != 200 {
		t.Fatalf("vault lock failed: %d", code)
	}
	if code, _ := doJSON("GET", "/api/vault/items", nil); code != http.StatusForbidden {
		t.Fatalf("expected 403 on locked vault items, got %d", code)
	}
	if code, out := doJSON("POST", "/api/vault/unlock", map[string]string{"password": "MasterPassword!1"}); code != 200 {
		t.Fatalf("vault unlock failed: %d %s", code, out)
	}
	if code, out := doJSON("GET", "/api/vault/items", nil); code != 200 {
		t.Fatalf("expected 200 on unlocked vault items, got %d %s", code, out)
	}
}
