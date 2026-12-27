package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/Finnidk132/UsefulUSB/internal/portable"
	"github.com/Finnidk132/UsefulUSB/internal/version"
)

// UpdateInfo describes the result of an update check.
type UpdateInfo struct {
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	Available      bool   `json:"available"`
	ReleaseName    string `json:"releaseName,omitempty"`
	ReleaseNotes   string `json:"releaseNotes,omitempty"`
	ReleaseURL     string `json:"releaseURL,omitempty"`
	PublishedAt    string `json:"publishedAt,omitempty"`
	DownloadURL    string `json:"downloadURL,omitempty"`
	ChecksumsURL   string `json:"checksumsURL,omitempty"`
	ExpectedSHA256 string `json:"expectedSHA256,omitempty"`
	CatalogURL     string `json:"catalogURL,omitempty"`
	CheckedAt      string `json:"checkedAt"`
	Source         string `json:"source"`
	Error          string `json:"error,omitempty"`
}

// ApplyState tracks download & apply progress.
type ApplyState struct {
	Status   string `json:"status"` // idle, checking, downloading, verifying, ready, restarting, error
	Progress int    `json:"progress"`
	Message  string `json:"message"`
	Error    string `json:"error,omitempty"`
}

// Updater checks GitHub Releases (or a custom manifest URL) and atomically updates UsefulUSB.exe.
type Updater struct {
	mu         sync.RWMutex
	paths      *portable.Paths
	cfgStore   *portable.ConfigStore
	apiBase    string // defaults to https://api.github.com
	rawBase    string // defaults to https://raw.githubusercontent.com
	lastInfo   *UpdateInfo
	applyState ApplyState
	onShutdown func()
}

// New creates an Updater.
func New(paths *portable.Paths, cfgStore *portable.ConfigStore, onShutdown func()) *Updater {
	return &Updater{
		paths:      paths,
		cfgStore:   cfgStore,
		apiBase:    "https://api.github.com",
		rawBase:    "https://raw.githubusercontent.com",
		applyState: ApplyState{Status: "idle"},
		onShutdown: onShutdown,
	}
}

// CleanupOldBinary removes UsefulUSB.exe.old left behind after an in-place self-update.
func CleanupOldBinary(exePath string) {
	oldPath := exePath + ".old"
	if _, err := os.Stat(oldPath); err != nil {
		return
	}
	go func() {
		for i := 0; i < 6; i++ {
			if err := os.Remove(oldPath); err == nil || os.IsNotExist(err) {
				return
			}
			time.Sleep(500 * time.Millisecond)
		}
	}()
}

// State returns the latest cached UpdateInfo and ApplyState.
func (u *Updater) State() (*UpdateInfo, ApplyState) {
	u.mu.RLock()
	defer u.mu.RUnlock()
	var cp *UpdateInfo
	if u.lastInfo != nil {
		v := *u.lastInfo
		cp = &v
	}
	return cp, u.applyState
}

func (u *Updater) setApply(status string, pct int, msg, errStr string) {
	u.mu.Lock()
	u.applyState = ApplyState{Status: status, Progress: pct, Message: msg, Error: errStr}
	u.mu.Unlock()
}

// StartBackgroundCheck runs an async update check shortly after boot when enabled.
func (u *Updater) StartBackgroundCheck() {
	go func() {
		time.Sleep(2 * time.Second)
		cfg := u.cfgStore.Get()
		if !cfg.AutoUpdateCheck {
			return
		}
		info, err := u.Check()
		if err != nil || !info.Available {
			return
		}
		if cfg.AutoUpdateInstall && info.DownloadURL != "" {
			if err := u.DownloadAndApply(info); err != nil {
				u.setApply("error", 0, "Automatisches Update fehlgeschlagen", err.Error())
			}
		}
	}()
}

// Check queries the configured custom manifest URL or GitHub Releases API (6s timeout).
func (u *Updater) Check() (UpdateInfo, error) {
	cfg := u.cfgStore.Get()
	info := UpdateInfo{
		CurrentVersion: version.Version,
		CheckedAt:      time.Now().Format("2006-01-02 15:04:05"),
	}

	cli := &http.Client{Timeout: 6 * time.Second}
	if strings.TrimSpace(cfg.CustomUpdateURL) != "" {
		info.Source = cfg.CustomUpdateURL
		req, err := http.NewRequest("GET", strings.TrimSpace(cfg.CustomUpdateURL), nil)
		if err != nil {
			info.Error = err.Error()
			return info, err
		}
		req.Header.Set("User-Agent", "UsefulUSB/"+version.Version)
		resp, err := cli.Do(req)
		if err != nil {
			info.Error = "Update-Server nicht erreichbar (offline?): " + err.Error()
			u.saveLast(info)
			return info, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			err = fmt.Errorf("HTTP %d vom Update-Server", resp.StatusCode)
			info.Error = err.Error()
			u.saveLast(info)
			return info, err
		}
		var man struct {
			Version      string `json:"version"`
			ReleaseNotes string `json:"releaseNotes"`
			DownloadURL  string `json:"downloadURL"`
			SHA256       string `json:"sha256"`
			CatalogURL   string `json:"catalogURL"`
			ReleaseURL   string `json:"releaseURL"`
			PublishedAt  string `json:"publishedAt"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&man); err != nil {
			info.Error = "Ungültiges Update-Manifest: " + err.Error()
			u.saveLast(info)
			return info, err
		}
		info.LatestVersion = strings.TrimPrefix(strings.TrimSpace(man.Version), "v")
		info.ReleaseNotes = man.ReleaseNotes
		info.DownloadURL = man.DownloadURL
		info.ExpectedSHA256 = strings.ToLower(strings.TrimSpace(man.SHA256))
		info.CatalogURL = man.CatalogURL
		info.ReleaseURL = man.ReleaseURL
		info.PublishedAt = man.PublishedAt
		info.Available = version.CompareSemver(info.LatestVersion, version.Version) > 0
		u.saveLast(info)
		return info, nil
	}

	repo := strings.TrimSpace(cfg.UpdateRepo)
	if repo == "" {
		repo = version.Repo
	}
	info.Source = "github:" + repo
	apiURL := fmt.Sprintf("%s/repos/%s/releases/latest", strings.TrimRight(u.apiBase, "/"), repo)
	req, err := http.NewRequest("GET", apiURL, nil)
	if err != nil {
		info.Error = err.Error()
		return info, err
	}
	req.Header.Set("User-Agent", "UsefulUSB/"+version.Version)
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := cli.Do(req)
	if err != nil {
		info.Error = "Keine Verbindung zu GitHub (Offline-Modus aktiv)"
		u.saveLast(info)
		return info, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 404 {
		info.LatestVersion = version.Version
		info.Error = "Noch kein Release auf GitHub veröffentlicht."
		u.saveLast(info)
		return info, nil
	}
	if resp.StatusCode != 200 {
		err = fmt.Errorf("GitHub API antwortete mit HTTP %d", resp.StatusCode)
		info.Error = err.Error()
		u.saveLast(info)
		return info, err
	}

	var rel struct {
		TagName     string `json:"tag_name"`
		Name        string `json:"name"`
		Body        string `json:"body"`
		HTMLURL     string `json:"html_url"`
		PublishedAt string `json:"published_at"`
		Assets      []struct {
			Name               string `json:"name"`
			BrowserDownloadURL string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil {
		info.Error = err.Error()
		u.saveLast(info)
		return info, err
	}
	info.LatestVersion = strings.TrimPrefix(strings.TrimSpace(rel.TagName), "v")
	info.ReleaseName = rel.Name
	info.ReleaseNotes = rel.Body
	info.ReleaseURL = rel.HTMLURL
	info.PublishedAt = rel.PublishedAt
	for _, a := range rel.Assets {
		lname := strings.ToLower(a.Name)
		switch {
		case lname == "usefulusb.exe":
			info.DownloadURL = a.BrowserDownloadURL
		case lname == "checksums.txt":
			info.ChecksumsURL = a.BrowserDownloadURL
		case lname == "catalog.json":
			info.CatalogURL = a.BrowserDownloadURL
		}
	}
	info.Available = version.CompareSemver(info.LatestVersion, version.Version) > 0
	u.saveLast(info)
	return info, nil
}

func (u *Updater) saveLast(info UpdateInfo) {
	u.mu.Lock()
	cp := info
	u.lastInfo = &cp
	u.mu.Unlock()
}

// DownloadAndApply downloads UsefulUSB.exe, verifies SHA-256 checksum, and swaps the binary atomically.
func (u *Updater) DownloadAndApply(info UpdateInfo) error {
	if info.DownloadURL == "" {
		return errors.New("Kein Download-Link für UsefulUSB.exe im Release gefunden")
	}
	u.setApply("downloading", 5, "Lade neue Version herunter …", "")

	cli := &http.Client{Timeout: 5 * time.Minute}
	req, err := http.NewRequest("GET", info.DownloadURL, nil)
	if err != nil {
		u.setApply("error", 0, "Download fehlgeschlagen", err.Error())
		return err
	}
	req.Header.Set("User-Agent", "UsefulUSB/"+version.Version)
	resp, err := cli.Do(req)
	if err != nil {
		u.setApply("error", 0, "Download fehlgeschlagen", err.Error())
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		err = fmt.Errorf("Download HTTP %d", resp.StatusCode)
		u.setApply("error", 0, "Download fehlgeschlagen", err.Error())
		return err
	}

	newPath := u.paths.ExePath + ".new"
	out, err := os.OpenFile(newPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		u.setApply("error", 0, "Konnte Update-Datei nicht speichern", err.Error())
		return err
	}

	hasher := sha256.New()
	total := resp.ContentLength
	var written int64
	buf := make([]byte, 32*1024)
	for {
		n, rErr := resp.Body.Read(buf)
		if n > 0 {
			if _, wErr := out.Write(buf[:n]); wErr != nil {
				out.Close()
				_ = os.Remove(newPath)
				u.setApply("error", 0, "Schreibfehler", wErr.Error())
				return wErr
			}
			hasher.Write(buf[:n])
			written += int64(n)
			if total > 0 {
				pct := 5 + int(float64(written)*75.0/float64(total))
				u.setApply("downloading", pct, fmt.Sprintf("Lade UsefulUSB v%s … (%.1f / %.1f MB)", info.LatestVersion, float64(written)/1048576, float64(total)/1048576), "")
			}
		}
		if rErr == io.EOF {
			break
		}
		if rErr != nil {
			out.Close()
			_ = os.Remove(newPath)
			u.setApply("error", 0, "Download unterbrochen", rErr.Error())
			return rErr
		}
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(newPath)
		return err
	}
	gotHash := hex.EncodeToString(hasher.Sum(nil))

	u.setApply("verifying", 85, "Prüfe SHA-256 Prüfsumme …", "")
	expected := strings.ToLower(strings.TrimSpace(info.ExpectedSHA256))
	if expected == "" && info.ChecksumsURL != "" {
		if h, err := fetchExpectedHash(info.ChecksumsURL, "UsefulUSB.exe"); err == nil {
			expected = h
		} else {
			_ = os.Remove(newPath)
			u.setApply("error", 0, "Prüfsumme konnte nicht geladen werden", err.Error())
			return err
		}
	}
	if expected != "" && gotHash != expected {
		_ = os.Remove(newPath)
		err := fmt.Errorf("SHA-256 stimmt nicht überein (erwartet %s, erhalten %s)", expected[:12], gotHash[:12])
		u.setApply("error", 0, "Sicherheitsprüfung fehlgeschlagen!", err.Error())
		return err
	}

	// Also refresh catalog quietly if included
	if info.CatalogURL != "" {
		_ = u.downloadCatalogURL(info.CatalogURL)
	}

	return u.swapAndRestart(newPath)
}

// ApplyLocalFile applies an offline update from an uploaded .exe payload.
func (u *Updater) ApplyLocalFile(data []byte) error {
	if len(data) < 64 || data[0] != 'M' || data[1] != 'Z' {
		return errors.New("Ungültige Windows-.exe-Datei (MZ-Header fehlt)")
	}
	newPath := u.paths.ExePath + ".new"
	if err := os.WriteFile(newPath, data, 0o755); err != nil {
		return err
	}
	return u.swapAndRestart(newPath)
}

func (u *Updater) swapAndRestart(newPath string) error {
	if runtime.GOOS != "windows" {
		// On Linux dev/test environments, leave .new staged and report ready.
		u.setApply("ready", 100, "Update heruntergeladen und geprüft (.new bereit — unter Windows erfolgt der automatische Neustart).", "")
		return nil
	}

	u.setApply("restarting", 95, "Installiere Update und starte neu …", "")
	exe := u.paths.ExePath
	oldPath := exe + ".old"
	_ = os.Remove(oldPath)

	// Windows allows renaming a currently running executable!
	if err := os.Rename(exe, oldPath); err == nil {
		if err := os.Rename(newPath, exe); err != nil {
			_ = os.Rename(oldPath, exe)
			return err
		}
		cmd := exec.Command(exe, "--updated")
		cmd.Dir = filepath.Dir(exe)
		if err := cmd.Start(); err != nil {
			return err
		}
		if u.onShutdown != nil {
			go func() {
				time.Sleep(400 * time.Millisecond)
				u.onShutdown()
			}()
		}
		u.setApply("restarting", 100, "Update installiert! UsefulUSB startet neu …", "")
		return nil
	}

	// Fallback: helper .cmd script in %TEMP%
	batPath := filepath.Join(os.TempDir(), fmt.Sprintf("uusb_update_%d.cmd", time.Now().UnixNano()))
	script := fmt.Sprintf("@echo off\r\ntimeout /t 2 /nobreak >nul\r\nmove /Y \"%s\" \"%s\" >nul\r\nstart \"\" \"%s\" --updated\r\ndel \"%%~f0\"\r\n", newPath, exe, exe)
	if err := os.WriteFile(batPath, []byte(script), 0o700); err != nil {
		return err
	}
	cmd := exec.Command("cmd.exe", "/C", batPath)
	if err := cmd.Start(); err != nil {
		return err
	}
	if u.onShutdown != nil {
		go func() {
			time.Sleep(400 * time.Millisecond)
			u.onShutdown()
		}()
	}
	u.setApply("restarting", 100, "Update wird nach dem Schließen angewendet …", "")
	return nil
}

// RefreshCatalog fetches the latest catalog.json from GitHub and saves it to catalog_cache.json.
func (u *Updater) RefreshCatalog() error {
	cfg := u.cfgStore.Get()
	repo := strings.TrimSpace(cfg.UpdateRepo)
	if repo == "" {
		repo = version.Repo
	}
	urls := []string{}
	if info, _ := u.State(); info != nil && info.CatalogURL != "" {
		urls = append(urls, info.CatalogURL)
	}
	urls = append(urls, fmt.Sprintf("%s/%s/main/catalog.json", strings.TrimRight(u.rawBase, "/"), repo))
	var lastErr error
	for _, url := range urls {
		if err := u.downloadCatalogURL(url); err == nil {
			return nil
		} else {
			lastErr = err
		}
	}
	return lastErr
}

func (u *Updater) downloadCatalogURL(url string) error {
	cli := &http.Client{Timeout: 8 * time.Second}
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "UsefulUSB/"+version.Version)
	resp, err := cli.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("Katalog HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return err
	}
	var check struct {
		Apps []any `json:"apps"`
	}
	if err := json.Unmarshal(body, &check); err != nil || len(check.Apps) == 0 {
		return errors.New("Ungültige catalog.json")
	}
	return portable.AtomicWriteFile(u.paths.CatalogCachePath, body, 0o644)
}

func fetchExpectedHash(url, filename string) (string, error) {
	cli := &http.Client{Timeout: 8 * time.Second}
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "UsefulUSB/"+version.Version)
	resp, err := cli.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("checksums.txt HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return "", err
	}
	target := strings.ToLower(filename)
	for _, line := range strings.Split(string(body), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 {
			name := strings.ToLower(filepath.Base(strings.TrimPrefix(fields[1], "*")))
			if name == target && len(fields[0]) == 64 {
				return strings.ToLower(fields[0]), nil
			}
		}
	}
	return "", fmt.Errorf("Kein SHA-256 Eintrag für %s in checksums.txt", filename)
}
