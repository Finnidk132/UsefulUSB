package apps

import (
	"archive/zip"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/Finnidk132/UsefulUSB/internal/portable"
)

//go:embed catalog.json
var embeddedCatalogJSON []byte

// Catalog holds the portable app definitions.
type Catalog struct {
	SchemaVersion int          `json:"schemaVersion"`
	UpdatedAt     string       `json:"updatedAt"`
	Apps          []CatalogApp `json:"apps"`
}

// CatalogApp describes an installable portable Windows application.
type CatalogApp struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Category    string `json:"category"`
	Description string `json:"description"`
	Icon        string `json:"icon"`
	Source      string `json:"source"` // "direct" or "github_release"
	URL         string `json:"url,omitempty"`
	Repo        string `json:"repo,omitempty"`
	AssetRegex  string `json:"assetRegex,omitempty"`
	ExeName     string `json:"exeName"`
	Archive     string `json:"archive"` // "zip" or "exe"
	Console     bool   `json:"console,omitempty"`
}

// AppStatus combines catalog metadata with local installation status.
type AppStatus struct {
	CatalogApp
	Installed   bool   `json:"installed"`
	InstallDir  string `json:"installDir,omitempty"`
	SizeBytes   int64  `json:"sizeBytes"`
	IsCustom    bool   `json:"isCustom,omitempty"`
	ExePath     string `json:"exePath,omitempty"`
	State       string `json:"state,omitempty"`    // "", "downloading", "extracting", "done", "error"
	Progress    int    `json:"progress,omitempty"` // 0..100
	ProgressMsg string `json:"progressMsg,omitempty"`
}

type installProgress struct {
	State    string
	Progress int
	Msg      string
}

type installMeta struct {
	ID          string `json:"id"`
	ExePath     string `json:"exePath"`
	Version     string `json:"version,omitempty"`
	InstalledAt string `json:"installedAt"`
}

// Manager manages portable apps installed in PortableApps/ on the USB stick.
type Manager struct {
	mu       sync.RWMutex
	paths    *portable.Paths
	cfgStore *portable.ConfigStore
	httpCli  *http.Client
	apiBase  string // defaults to https://api.github.com (overridable in tests)
	prog     map[string]installProgress
}

// NewManager creates a portable app manager.
func NewManager(paths *portable.Paths, cfgStore *portable.ConfigStore) *Manager {
	return &Manager{
		paths:    paths,
		cfgStore: cfgStore,
		httpCli: &http.Client{
			Timeout: 10 * time.Minute,
		},
		apiBase: "https://api.github.com",
		prog:    map[string]installProgress{},
	}
}

// EmbeddedCatalog returns the bundled default catalog JSON.
func EmbeddedCatalog() []byte {
	return append([]byte(nil), embeddedCatalogJSON...)
}

// LoadCatalog reads UsefulUSB_Data/catalog_cache.json when valid, else falls back to embedded catalog.
func (m *Manager) LoadCatalog() Catalog {
	var cat Catalog
	if b, err := os.ReadFile(m.paths.CatalogCachePath); err == nil {
		if json.Unmarshal(b, &cat) == nil && len(cat.Apps) > 0 {
			return cat
		}
	}
	_ = json.Unmarshal(embeddedCatalogJSON, &cat)
	return cat
}

// List returns all catalog apps plus custom apps merged with installation and live progress state.
func (m *Manager) List() []AppStatus {
	cat := m.LoadCatalog()
	m.mu.RLock()
	progCopy := map[string]installProgress{}
	for k, v := range m.prog {
		progCopy[k] = v
	}
	m.mu.RUnlock()

	var out []AppStatus
	for _, a := range cat.Apps {
		st := AppStatus{CatalogApp: a}
		dir := filepath.Join(m.paths.AppsDir, a.ID)
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			exe := m.findExe(dir, a.ExeName)
			if exe != "" {
				st.Installed = true
				st.InstallDir = dir
				st.ExePath = exe
				st.SizeBytes = dirSize(dir)
			}
		}
		if p, ok := progCopy[a.ID]; ok {
			st.State = p.State
			st.Progress = p.Progress
			st.ProgressMsg = p.Msg
		}
		out = append(out, st)
	}

	// Append user-defined custom apps
	cfg := m.cfgStore.Get()
	for _, ca := range cfg.CustomApps {
		exePath := ca.ExePath
		if !filepath.IsAbs(exePath) {
			exePath = filepath.Join(m.paths.RootDir, exePath)
		}
		_, err := os.Stat(exePath)
		out = append(out, AppStatus{
			CatalogApp: CatalogApp{
				ID:          ca.ID,
				Name:        ca.Name,
				Category:    fallbackStr(ca.Category, "Eigene Apps"),
				Description: fallbackStr(ca.Description, "Eigene portable Anwendung vom USB-Stick."),
				Icon:        "🧩",
				Source:      "custom",
				ExeName:     filepath.Base(exePath),
			},
			Installed: err == nil,
			IsCustom:  true,
			ExePath:   exePath,
		})
	}
	return out
}

func (m *Manager) setProgress(id, state string, pct int, msg string) {
	m.mu.Lock()
	m.prog[id] = installProgress{State: state, Progress: pct, Msg: msg}
	m.mu.Unlock()
}

// Progress returns current installation progress map.
func (m *Manager) Progress() map[string]AppStatus {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := map[string]AppStatus{}
	for id, p := range m.prog {
		out[id] = AppStatus{State: p.State, Progress: p.Progress, ProgressMsg: p.Msg}
	}
	return out
}

// FindCatalogApp looks up a catalog entry by ID.
func (m *Manager) FindCatalogApp(id string) (CatalogApp, bool) {
	for _, a := range m.LoadCatalog().Apps {
		if a.ID == id {
			return a, true
		}
	}
	return CatalogApp{}, false
}

// StartInstallAsync starts installation in a background goroutine.
func (m *Manager) StartInstallAsync(id string) error {
	app, ok := m.FindCatalogApp(id)
	if !ok {
		return errors.New("App nicht im Katalog gefunden")
	}
	m.mu.RLock()
	if p, busy := m.prog[id]; busy && (p.State == "downloading" || p.State == "extracting") {
		m.mu.RUnlock()
		return errors.New("Installation läuft bereits")
	}
	m.mu.RUnlock()

	m.setProgress(id, "downloading", 1, "Suche Download-Quelle …")
	go func() {
		if err := m.InstallSync(app); err != nil {
			m.setProgress(id, "error", 0, err.Error())
		} else {
			m.setProgress(id, "done", 100, "Erfolgreich installiert!")
		}
	}()
	return nil
}

// InstallSync downloads and installs a portable app into PortableApps/<id>/.
func (m *Manager) InstallSync(app CatalogApp) error {
	if err := os.MkdirAll(m.paths.AppsDir, 0o755); err != nil {
		return err
	}
	dlURL, ver, err := m.resolveDownloadURL(app)
	if err != nil {
		return err
	}
	m.setProgress(app.ID, "downloading", 5, "Lade herunter …")

	req, err := http.NewRequest("GET", dlURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "UsefulUSB/1.0")
	resp, err := m.httpCli.Do(req)
	if err != nil {
		return fmt.Errorf("Download fehlgeschlagen: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("Server antwortete mit HTTP %d", resp.StatusCode)
	}

	tmpFile, err := os.CreateTemp(m.paths.AppsDir, app.ID+"_dl_*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	total := resp.ContentLength
	var written int64
	buf := make([]byte, 32*1024)
	lastPct := 5
	for {
		n, rErr := resp.Body.Read(buf)
		if n > 0 {
			if _, wErr := tmpFile.Write(buf[:n]); wErr != nil {
				tmpFile.Close()
				return wErr
			}
			written += int64(n)
			if total > 0 {
				pct := 5 + int(float64(written)*75.0/float64(total))
				if pct > lastPct+1 || pct == 80 {
					lastPct = pct
					m.setProgress(app.ID, "downloading", pct, fmt.Sprintf("Lade herunter … (%.1f / %.1f MB)", float64(written)/1048576, float64(total)/1048576))
				}
			}
		}
		if rErr == io.EOF {
			break
		}
		if rErr != nil {
			tmpFile.Close()
			return rErr
		}
	}
	if err := tmpFile.Close(); err != nil {
		return err
	}

	targetDir := filepath.Join(m.paths.AppsDir, app.ID)
	_ = os.RemoveAll(targetDir)
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return err
	}

	m.setProgress(app.ID, "extracting", 85, "Entpacke Dateien auf den USB-Stick …")
	if strings.EqualFold(app.Archive, "exe") {
		dstName := app.ExeName
		if dstName == "" {
			dstName = app.ID + ".exe"
		}
		dst := filepath.Join(targetDir, dstName)
		if err := copyFile(tmpPath, dst, 0o755); err != nil {
			return err
		}
	} else {
		if err := unzipSafe(tmpPath, targetDir); err != nil {
			_ = os.RemoveAll(targetDir)
			return fmt.Errorf("Entpacken fehlgeschlagen: %w", err)
		}
	}

	exePath := m.findExe(targetDir, app.ExeName)
	meta, _ := json.MarshalIndent(installMeta{
		ID:          app.ID,
		ExePath:     exePath,
		Version:     ver,
		InstalledAt: time.Now().Format(time.RFC3339),
	}, "", "  ")
	_ = os.WriteFile(filepath.Join(targetDir, ".usefulusb_meta.json"), meta, 0o644)
	return nil
}

func (m *Manager) resolveDownloadURL(app CatalogApp) (string, string, error) {
	if app.Source == "direct" {
		if app.URL == "" {
			return "", "", errors.New("Download-URL fehlt")
		}
		return app.URL, "", nil
	}
	if app.Source == "github_release" {
		apiURL := fmt.Sprintf("%s/repos/%s/releases/latest", strings.TrimRight(m.apiBase, "/"), app.Repo)
		req, err := http.NewRequest("GET", apiURL, nil)
		if err != nil {
			return "", "", err
		}
		req.Header.Set("User-Agent", "UsefulUSB/1.0")
		req.Header.Set("Accept", "application/vnd.github+json")
		cli := &http.Client{Timeout: 12 * time.Second}
		resp, err := cli.Do(req)
		if err != nil {
			return "", "", fmt.Errorf("GitHub API nicht erreichbar: %w", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return "", "", fmt.Errorf("GitHub API HTTP %d für %s", resp.StatusCode, app.Repo)
		}
		var rel struct {
			TagName string `json:"tag_name"`
			Assets  []struct {
				Name               string `json:"name"`
				BrowserDownloadURL string `json:"browser_download_url"`
			} `json:"assets"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil {
			return "", "", err
		}
		re, err := regexp.Compile(app.AssetRegex)
		if err != nil {
			return "", "", err
		}
		for _, a := range rel.Assets {
			if re.MatchString(a.Name) {
				return a.BrowserDownloadURL, rel.TagName, nil
			}
		}
		return "", "", fmt.Errorf("Passendes Asset (%s) in %s %s nicht gefunden", app.AssetRegex, app.Repo, rel.TagName)
	}
	return "", "", errors.New("Unbekannte Download-Quelle")
}

// Launch starts an installed catalog or custom portable app detached.
func (m *Manager) Launch(id string) error {
	var exePath string
	var isConsole bool
	for _, st := range m.List() {
		if st.ID == id {
			if !st.Installed || st.ExePath == "" {
				return errors.New("App ist nicht installiert oder ausführbare Datei fehlt")
			}
			exePath = st.ExePath
			isConsole = st.Console
			break
		}
	}
	if exePath == "" {
		return errors.New("App nicht gefunden")
	}
	if runtime.GOOS != "windows" {
		return errors.New("Portable Windows-Apps können nur unter Windows direkt gestartet werden")
	}
	if isConsole {
		cmd := exec.Command("cmd.exe", "/c", "start", "UsefulUSB", "cmd.exe", "/k", exePath)
		cmd.Dir = filepath.Dir(exePath)
		return cmd.Start()
	}
	cmd := exec.Command(exePath)
	cmd.Dir = filepath.Dir(exePath)
	return cmd.Start()
}

// Uninstall removes an installed catalog app folder or removes a custom app entry.
func (m *Manager) Uninstall(id string) error {
	if strings.HasPrefix(id, "custom_") {
		_, err := m.cfgStore.Update(func(c *portable.Config) {
			out := make([]portable.CustomApp, 0, len(c.CustomApps))
			for _, a := range c.CustomApps {
				if a.ID != id {
					out = append(out, a)
				}
			}
			c.CustomApps = out
		})
		return err
	}
	// Ensure safe path inside PortableApps/
	cleanID := filepath.Base(id)
	if cleanID == "." || cleanID == ".." || cleanID != id {
		return errors.New("Ungültige App-ID")
	}
	dir := filepath.Join(m.paths.AppsDir, cleanID)
	if err := os.RemoveAll(dir); err != nil {
		if runtime.GOOS == "windows" {
			_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, wErr error) error {
				if wErr == nil && !d.IsDir() && strings.HasSuffix(strings.ToLower(d.Name()), ".exe") {
					_ = exec.Command("taskkill.exe", "/IM", d.Name(), "/F", "/T").Run()
				}
				return nil
			})
			time.Sleep(400 * time.Millisecond)
			if retryErr := os.RemoveAll(dir); retryErr != nil {
				return fmt.Errorf("App konnte nicht entfernt werden (bitte schließe laufende Fenster/Tray-Symbole der App): %w", retryErr)
			}
		} else {
			return err
		}
	}
	m.mu.Lock()
	delete(m.prog, id)
	m.mu.Unlock()
	return nil
}

// AddCustomApp registers a user-supplied portable .exe on the stick.
func (m *Manager) AddCustomApp(name, exePath, category, description string) (portable.CustomApp, error) {
	name = strings.TrimSpace(name)
	exePath = strings.TrimSpace(exePath)
	if name == "" || exePath == "" {
		return portable.CustomApp{}, errors.New("Name und Pfad zur .exe sind erforderlich")
	}
	// Convert absolute path inside stick root to relative path so stick stays portable across drive letters!
	stored := exePath
	if filepath.IsAbs(exePath) {
		if rel, err := filepath.Rel(m.paths.RootDir, exePath); err == nil && !strings.HasPrefix(rel, "..") {
			stored = rel
		}
	}
	app := portable.CustomApp{
		ID:          fmt.Sprintf("custom_%d", time.Now().UnixNano()),
		Name:        name,
		Category:    fallbackStr(strings.TrimSpace(category), "Eigene Apps"),
		Description: strings.TrimSpace(description),
		ExePath:     stored,
	}
	_, err := m.cfgStore.Update(func(c *portable.Config) {
		c.CustomApps = append(c.CustomApps, app)
	})
	return app, err
}

func (m *Manager) findExe(dir, preferred string) string {
	if preferred != "" {
		direct := filepath.Join(dir, preferred)
		if fi, err := os.Stat(direct); err == nil && !fi.IsDir() {
			return direct
		}
	}
	var matchPref, firstExe string
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if preferred != "" && strings.EqualFold(d.Name(), preferred) {
			matchPref = p
			return fs.SkipAll
		}
		if firstExe == "" && strings.HasSuffix(strings.ToLower(d.Name()), ".exe") {
			firstExe = p
		}
		return nil
	})
	if matchPref != "" {
		return matchPref
	}
	return firstExe
}

func unzipSafe(zipPath, destDir string) error {
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer r.Close()
	cleanDest := filepath.Clean(destDir) + string(os.PathSeparator)

	for _, f := range r.File {
		// Zip-slip protection
		target := filepath.Join(destDir, f.Name)
		cleanTarget := filepath.Clean(target)
		if cleanTarget != filepath.Clean(destDir) && !strings.HasPrefix(cleanTarget, cleanDest) {
			return fmt.Errorf("unsicherer ZIP-Pfad blockiert: %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(cleanTarget, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(cleanTarget), 0o755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(cleanTarget, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			rc.Close()
			return err
		}
		_, copyErr := io.Copy(out, io.LimitReader(rc, 512*1024*1024))
		closeErr := out.Close()
		rc.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func copyFile(src, dst string, perm os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func dirSize(dir string) int64 {
	var total int64
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if fi, err := d.Info(); err == nil {
			total += fi.Size()
		}
		return nil
	})
	return total
}

func fallbackStr(s, fb string) string {
	if s == "" {
		return fb
	}
	return s
}
