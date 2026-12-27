package server

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Finnidk132/UsefulUSB/internal/apps"
	"github.com/Finnidk132/UsefulUSB/internal/crypto"
	"github.com/Finnidk132/UsefulUSB/internal/maint"
	"github.com/Finnidk132/UsefulUSB/internal/portable"
	"github.com/Finnidk132/UsefulUSB/internal/qrcode"
	"github.com/Finnidk132/UsefulUSB/internal/sysinfo"
	"github.com/Finnidk132/UsefulUSB/internal/updater"
	"github.com/Finnidk132/UsefulUSB/internal/version"
	"github.com/Finnidk132/UsefulUSB/internal/web"
)

const sessionCookieName = "uusb_session"

// Server serves the embedded UsefulUSB web UI and authenticated local JSON API.
type Server struct {
	token      string
	paths      *portable.Paths
	cfgStore   *portable.ConfigStore
	notesStore *portable.NotesStore
	vault      *crypto.Vault
	appsMgr    *apps.Manager
	updater    *updater.Updater
	onShutdown func()
	mu         sync.Mutex
	lastBeat   time.Time
	hadClient  bool
}

// New constructs a fully wired UsefulUSB HTTP Server.
func New(
	token string,
	paths *portable.Paths,
	cfgStore *portable.ConfigStore,
	notesStore *portable.NotesStore,
	vault *crypto.Vault,
	appsMgr *apps.Manager,
	upd *updater.Updater,
	onShutdown func(),
) *Server {
	return &Server{
		token:      token,
		paths:      paths,
		cfgStore:   cfgStore,
		notesStore: notesStore,
		vault:      vault,
		appsMgr:    appsMgr,
		updater:    upd,
		onShutdown: onShutdown,
		lastBeat:   time.Now(),
	}
}

// HadClient returns true if at least one browser request authenticated.
func (s *Server) HadClient() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.hadClient
}

// LastHeartbeat returns the time of the most recent client heartbeat.
func (s *Server) LastHeartbeat() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.lastBeat
}

func (s *Server) touchHeartbeat() {
	s.mu.Lock()
	s.lastBeat = time.Now()
	s.hadClient = true
	s.mu.Unlock()
}

// Handler returns the root http.Handler with security headers and token auth.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	staticFS, err := fs.Sub(web.StaticFS, "static")
	if err != nil {
		panic(err)
	}
	fileSrv := http.FileServer(http.FS(staticFS))

	// Public static entry (captures ?token=<tok> into HttpOnly SameSite=Strict cookie)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if qTok := r.URL.Query().Get("token"); qTok != "" && s.validToken(qTok) {
			http.SetCookie(w, &http.Cookie{
				Name:     sessionCookieName,
				Value:    s.token,
				Path:     "/",
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			s.touchHeartbeat()
			// Redirect cleanly to strip token from URL bar
			if r.URL.Path == "/" {
				http.Redirect(w, r, "/", http.StatusFound)
				return
			}
		}
		if r.URL.Path == "/" {
			w.Header().Set("Cache-Control", "no-store")
		}
		fileSrv.ServeHTTP(w, r)
	})

	// Authenticated API endpoints
	api := http.NewServeMux()
	api.HandleFunc("POST /api/heartbeat", s.handleHeartbeat)
	api.HandleFunc("POST /api/shutdown", s.handleShutdown)

	api.HandleFunc("GET /api/dashboard", s.handleDashboard)
	api.HandleFunc("GET /api/config", s.handleGetConfig)
	api.HandleFunc("POST /api/config", s.handleUpdateConfig)

	api.HandleFunc("GET /api/sysinfo", s.handleSysinfo)
	api.HandleFunc("GET /api/sysinfo/export", s.handleSysinfoExport)

	api.HandleFunc("POST /api/password/generate", s.handlePasswordGen)
	api.HandleFunc("POST /api/password/analyze", s.handlePasswordAnalyze)

	api.HandleFunc("POST /api/filecrypt/encrypt", s.handleEncryptFile)
	api.HandleFunc("POST /api/filecrypt/decrypt", s.handleDecryptFile)
	api.HandleFunc("POST /api/filecrypt/upload-encrypt", s.handleUploadEncrypt)
	api.HandleFunc("POST /api/filecrypt/upload-decrypt", s.handleUploadDecrypt)

	api.HandleFunc("POST /api/duplicates/scan", s.handleDupScan)
	api.HandleFunc("POST /api/duplicates/delete", s.handleDupDelete)

	api.HandleFunc("POST /api/qr/svg", s.handleQRSVG)
	api.HandleFunc("POST /api/qr/png", s.handleQRPNG)

	api.HandleFunc("GET /api/notes", s.handleNotesList)
	api.HandleFunc("POST /api/notes", s.handleNotesUpsert)
	api.HandleFunc("DELETE /api/notes/{id}", s.handleNotesDelete)

	api.HandleFunc("POST /api/hash/text", s.handleHashText)
	api.HandleFunc("POST /api/hash/file", s.handleHashFile)

	api.HandleFunc("POST /api/disk/analyze", s.handleDiskAnalyze)
	api.HandleFunc("GET /api/cleaner/scan", s.handleCleanerScan)
	api.HandleFunc("POST /api/cleaner/clean", s.handleCleanerClean)

	api.HandleFunc("GET /api/autostart", s.handleAutostartList)
	api.HandleFunc("POST /api/autostart/toggle", s.handleAutostartToggle)

	api.HandleFunc("GET /api/processes", s.handleProcessesList)
	api.HandleFunc("POST /api/processes/kill", s.handleProcessesKill)
	api.HandleFunc("GET /api/connections", s.handleConnectionsList)

	api.HandleFunc("POST /api/network/ping", s.handleNetPing)
	api.HandleFunc("POST /api/network/dns", s.handleNetDNS)
	api.HandleFunc("POST /api/network/ports", s.handleNetPorts)
	api.HandleFunc("GET /api/wifi", s.handleWiFi)

	api.HandleFunc("GET /api/apps", s.handleAppsList)
	api.HandleFunc("GET /api/apps/progress", s.handleAppsProgress)
	api.HandleFunc("POST /api/apps/install", s.handleAppsInstall)
	api.HandleFunc("POST /api/apps/launch", s.handleAppsLaunch)
	api.HandleFunc("POST /api/apps/uninstall", s.handleAppsUninstall)
	api.HandleFunc("POST /api/apps/custom", s.handleAppsAddCustom)
	api.HandleFunc("POST /api/apps/refresh", s.handleAppsRefresh)

	api.HandleFunc("GET /api/vault/status", s.handleVaultStatus)
	api.HandleFunc("POST /api/vault/init", s.handleVaultInit)
	api.HandleFunc("POST /api/vault/unlock", s.handleVaultUnlock)
	api.HandleFunc("POST /api/vault/lock", s.handleVaultLock)
	api.HandleFunc("POST /api/vault/password", s.handleVaultChangePw)
	api.HandleFunc("GET /api/vault/items", s.handleVaultItems)
	api.HandleFunc("POST /api/vault/logins", s.handleVaultUpsertLogin)
	api.HandleFunc("DELETE /api/vault/logins/{id}", s.handleVaultDeleteLogin)
	api.HandleFunc("POST /api/vault/notes", s.handleVaultUpsertNote)
	api.HandleFunc("DELETE /api/vault/notes/{id}", s.handleVaultDeleteNote)
	api.HandleFunc("POST /api/vault/files", s.handleVaultUploadFile)
	api.HandleFunc("GET /api/vault/files/{id}", s.handleVaultDownloadFile)
	api.HandleFunc("DELETE /api/vault/files/{id}", s.handleVaultDeleteFile)

	api.HandleFunc("GET /api/update/status", s.handleUpdateStatus)
	api.HandleFunc("POST /api/update/check", s.handleUpdateCheck)
	api.HandleFunc("POST /api/update/apply", s.handleUpdateApply)
	api.HandleFunc("POST /api/update/upload", s.handleUpdateUpload)

	mux.Handle("/api/", s.requireAuth(api))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		mux.ServeHTTP(w, r)
	})
}

func (s *Server) validToken(t string) bool {
	if len(t) != len(s.token) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(t), []byte(s.token)) == 1
}

func (s *Server) requireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UsefulUSB-Token")
		if tok == "" {
			if c, err := r.Cookie(sessionCookieName); err == nil {
				tok = c.Value
			}
		}
		if !s.validToken(tok) {
			writeErr(w, http.StatusUnauthorized, "Nicht autorisiert (Sitzungstoken fehlt oder ungültig)")
			return
		}
		s.touchHeartbeat()
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	return json.NewDecoder(io.LimitReader(r.Body, 4*1024*1024)).Decode(dst)
}

func (s *Server) handleHeartbeat(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, map[string]any{"ok": true, "version": version.Version})
}

func (s *Server) handleShutdown(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, map[string]bool{"ok": true})
	if s.onShutdown != nil {
		go func() {
			time.Sleep(150 * time.Millisecond)
			s.onShutdown()
		}()
	}
}

func (s *Server) handleDashboard(w http.ResponseWriter, _ *http.Request) {
	usbUsage, hasUsage := sysinfo.DriveUsage(s.paths.RootDir)
	updInfo, updApply := s.updater.State()
	allApps := s.appsMgr.List()
	installedCount := 0
	for _, a := range allApps {
		if a.Installed {
			installedCount++
		}
	}
	homeDir, _ := os.UserHomeDir()
	downloads := ""
	documents := ""
	if homeDir != "" {
		downloads = filepath.Join(homeDir, "Downloads")
		documents = filepath.Join(homeDir, "Documents")
	}
	writeJSON(w, 200, map[string]any{
		"version":        version.Version,
		"buildDate":      version.BuildDate,
		"rootDir":        s.paths.RootDir,
		"usbUsage":       usbUsage,
		"hasUsage":       hasUsage,
		"downloadsDir":   downloads,
		"documentsDir":   documents,
		"config":         s.cfgStore.Get(),
		"vault":          s.vault.Status(),
		"appsTotal":      len(allApps),
		"appsInstalled":  installedCount,
		"updateInfo":     updInfo,
		"updateApply":    updApply,
		"notesCount":     len(s.notesStore.List()),
		"quickProcesses": len(s.appsMgr.List()),
	})
}

func (s *Server) handleGetConfig(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, s.cfgStore.Get())
}

func (s *Server) handleUpdateConfig(w http.ResponseWriter, r *http.Request) {
	var patch map[string]json.RawMessage
	if err := readJSON(r, &patch); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	updated, err := s.cfgStore.Update(func(c *portable.Config) {
		if raw, ok := patch["theme"]; ok {
			_ = json.Unmarshal(raw, &c.Theme)
		}
		if raw, ok := patch["favorites"]; ok {
			_ = json.Unmarshal(raw, &c.Favorites)
		}
		if raw, ok := patch["autoUpdateCheck"]; ok {
			_ = json.Unmarshal(raw, &c.AutoUpdateCheck)
		}
		if raw, ok := patch["autoUpdateInstall"]; ok {
			_ = json.Unmarshal(raw, &c.AutoUpdateInstall)
		}
		if raw, ok := patch["updateRepo"]; ok {
			_ = json.Unmarshal(raw, &c.UpdateRepo)
		}
		if raw, ok := patch["customUpdateURL"]; ok {
			_ = json.Unmarshal(raw, &c.CustomUpdateURL)
		}
		if raw, ok := patch["vaultAutoLockMin"]; ok {
			_ = json.Unmarshal(raw, &c.VaultAutoLockMin)
			s.vault.SetAutoLockMinutes(c.VaultAutoLockMin)
		}
		if raw, ok := patch["pomodoroStats"]; ok {
			_ = json.Unmarshal(raw, &c.PomodoroStats)
		}
		if raw, ok := patch["gameHighscores"]; ok {
			_ = json.Unmarshal(raw, &c.GameHighscores)
		}
		if raw, ok := patch["colorSwatches"]; ok {
			_ = json.Unmarshal(raw, &c.ColorSwatches)
		}
		if raw, ok := patch["stickName"]; ok {
			_ = json.Unmarshal(raw, &c.StickName)
		}
	})
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, updated)
}

func (s *Server) handleSysinfo(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, sysinfo.Collect())
}

func (s *Server) handleSysinfoExport(w http.ResponseWriter, r *http.Request) {
	ov := sysinfo.Collect()
	format := strings.ToLower(r.URL.Query().Get("format"))
	if format == "json" {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="UsefulUSB-SystemInfo.json"`)
		_, _ = w.Write([]byte(ov.FormatReportJSON()))
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="UsefulUSB-SystemInfo.txt"`)
	_, _ = w.Write([]byte(ov.FormatReportTXT()))
}

func (s *Server) handlePasswordGen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mode       string `json:"mode"` // random | passphrase
		Length     int    `json:"length"`
		Lowercase  bool   `json:"lowercase"`
		Uppercase  bool   `json:"uppercase"`
		Digits     bool   `json:"digits"`
		Symbols    bool   `json:"symbols"`
		NoSimilar  bool   `json:"noSimilar"`
		Words      int    `json:"words"`
		Separator  string `json:"separator"`
		AddNumber  bool   `json:"addNumber"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var res crypto.PasswordResult
	var err error
	if req.Mode == "passphrase" {
		res, err = crypto.GeneratePassphrase(req.Words, req.Separator, req.AddNumber)
	} else {
		res, err = crypto.GeneratePassword(crypto.PasswordOptions{
			Length:    req.Length,
			Lowercase: req.Lowercase,
			Uppercase: req.Uppercase,
			Digits:    req.Digits,
			Symbols:   req.Symbols,
			NoSimilar: req.NoSimilar,
		})
	}
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) handlePasswordAnalyze(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, crypto.AnalyzePassword(req.Password))
}

func (s *Server) handleEncryptFile(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SrcPath  string `json:"srcPath"`
		DstPath  string `json:"dstPath"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	out, err := crypto.EncryptFile(strings.TrimSpace(req.SrcPath), strings.TrimSpace(req.DstPath), req.Password)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]string{"outputPath": out})
}

func (s *Server) handleDecryptFile(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SrcPath  string `json:"srcPath"`
		DstPath  string `json:"dstPath"`
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	out, err := crypto.DecryptFile(strings.TrimSpace(req.SrcPath), strings.TrimSpace(req.DstPath), req.Password)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]string{"outputPath": out})
}

func (s *Server) handleUploadEncrypt(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(128 << 20); err != nil {
		writeErr(w, 400, "Datei zu groß oder ungültiges Formular")
		return
	}
	pw := r.FormValue("password")
	f, hdr, err := r.FormFile("file")
	if err != nil {
		writeErr(w, 400, "Keine Datei ausgewählt")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 128<<20))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	enc, err := crypto.EncryptBytes(data, pw)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.uusbenc"`, filepath.Base(hdr.Filename)))
	_, _ = w.Write(enc)
}

func (s *Server) handleUploadDecrypt(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(128 << 20); err != nil {
		writeErr(w, 400, "Datei zu groß oder ungültiges Formular")
		return
	}
	pw := r.FormValue("password")
	f, hdr, err := r.FormFile("file")
	if err != nil {
		writeErr(w, 400, "Keine Datei ausgewählt")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 128<<20))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	dec, err := crypto.DecryptBytes(data, pw)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	name := filepath.Base(hdr.Filename)
	if strings.HasSuffix(strings.ToLower(name), ".uusbenc") {
		name = name[:len(name)-len(".uusbenc")]
	} else {
		name += ".decrypted"
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, name))
	_, _ = w.Write(dec)
}

func (s *Server) handleDupScan(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		MinSize int64  `json:"minSize"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if strings.TrimSpace(req.Path) == "" {
		req.Path = s.paths.RootDir
	}
	rep, err := maint.FindDuplicates(req.Path, req.MinSize, 40000)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, rep)
}

func (s *Server) handleDupDelete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Root  string   `json:"root"`
		Paths []string `json:"paths"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	res, err := maint.DeleteDuplicates(req.Root, req.Paths)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, res)
}

type qrReq struct {
	Mode     string `json:"mode"` // text | wifi
	Text     string `json:"text"`
	SSID     string `json:"ssid"`
	Password string `json:"password"`
	Auth     string `json:"auth"`
	Hidden   bool   `json:"hidden"`
	ECC      string `json:"ecc"`
	FG       string `json:"fg"`
	BG       string `json:"bg"`
	Size     int    `json:"size"`
}

func buildQR(req qrReq) (*qrcode.QRCode, error) {
	content := req.Text
	if req.Mode == "wifi" {
		content = qrcode.WiFiPayload(req.SSID, req.Password, req.Auth, req.Hidden)
	}
	if strings.TrimSpace(content) == "" {
		return nil, fmt.Errorf("Bitte Text, Link oder WLAN-Daten eingeben")
	}
	return qrcode.Encode(content, qrcode.ParseECC(req.ECC))
}

func (s *Server) handleQRSVG(w http.ResponseWriter, r *http.Request) {
	var req qrReq
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	qr, err := buildQR(req)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{
		"svg":     qr.SVG(req.Size, req.FG, req.BG),
		"version": qr.Version,
		"size":    qr.Size,
	})
}

func (s *Server) handleQRPNG(w http.ResponseWriter, r *http.Request) {
	var req qrReq
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	qr, err := buildQR(req)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	pngBytes, err := qr.PNG(req.Size, req.FG, req.BG)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Content-Disposition", `attachment; filename="UsefulUSB-QR.png"`)
	_, _ = w.Write(pngBytes)
}

func (s *Server) handleNotesList(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, s.notesStore.List())
}

func (s *Server) handleNotesUpsert(w http.ResponseWriter, r *http.Request) {
	var n portable.Note
	if err := readJSON(r, &n); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	saved, err := s.notesStore.Upsert(n)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, saved)
}

func (s *Server) handleNotesDelete(w http.ResponseWriter, r *http.Request) {
	if err := s.notesStore.Delete(r.PathValue("id")); err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleHashText(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text    string `json:"text"`
		Compare string `json:"compare"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, maint.HashBytes([]byte(req.Text), "Text", req.Compare))
}

func (s *Server) handleHashFile(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Compare string `json:"compare"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	res, err := maint.HashFile(strings.TrimSpace(req.Path), req.Compare)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) handleDiskAnalyze(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if strings.TrimSpace(req.Path) == "" {
		req.Path = s.paths.RootDir
	}
	rep, err := maint.AnalyzeDisk(req.Path, 50000)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, rep)
}

func (s *Server) handleCleanerScan(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, maint.ScanTempTargets())
}

func (s *Server) handleCleanerClean(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []string `json:"ids"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, maint.CleanTempTargets(req.IDs))
}

func (s *Server) handleAutostartList(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, maint.ListAutostart(s.paths.DisabledAutoPath))
}

func (s *Server) handleAutostartToggle(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID     string `json:"id"`
		Enable bool   `json:"enable"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := maint.ToggleAutostart(s.paths.DisabledAutoPath, req.ID, req.Enable); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, maint.ListAutostart(s.paths.DisabledAutoPath))
}

func (s *Server) handleProcessesList(w http.ResponseWriter, _ *http.Request) {
	list, err := maint.ListProcesses()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, list)
}

func (s *Server) handleProcessesKill(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PID int `json:"pid"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := maint.KillProcess(req.PID); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleConnectionsList(w http.ResponseWriter, _ *http.Request) {
	list, err := maint.ListConnections()
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, list)
}

func (s *Server) handleNetPing(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Host  string `json:"host"`
		Count int    `json:"count"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	out, err := maint.PingHost(req.Host, req.Count)
	errMsg := ""
	if err != nil {
		errMsg = err.Error()
	}
	writeJSON(w, 200, map[string]string{"output": out, "error": errMsg})
}

func (s *Server) handleNetDNS(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Host string `json:"host"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	res, err := maint.LookupDNS(req.Host)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) handleNetPorts(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Host      string `json:"host"`
		Ports     string `json:"ports"`
		TimeoutMs int    `json:"timeoutMs"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var ports []int
	if strings.TrimSpace(req.Ports) != "" {
		ports = maint.ParsePortList(req.Ports)
	}
	res, err := maint.ScanPorts(req.Host, ports, req.TimeoutMs)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, res)
}

func (s *Server) handleWiFi(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, maint.GetWiFiInfo())
}

func (s *Server) handleAppsList(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, s.appsMgr.List())
}

func (s *Server) handleAppsProgress(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, s.appsMgr.Progress())
}

func (s *Server) handleAppsInstall(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := s.appsMgr.StartInstallAsync(req.ID); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleAppsLaunch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := s.appsMgr.Launch(req.ID); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleAppsUninstall(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID string `json:"id"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := s.appsMgr.Uninstall(req.ID); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleAppsAddCustom(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name        string `json:"name"`
		ExePath     string `json:"exePath"`
		Category    string `json:"category"`
		Description string `json:"description"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	ca, err := s.appsMgr.AddCustomApp(req.Name, req.ExePath, req.Category, req.Description)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, ca)
}

func (s *Server) handleAppsRefresh(w http.ResponseWriter, _ *http.Request) {
	if err := s.updater.RefreshCatalog(); err != nil {
		writeErr(w, 502, "Katalog konnte nicht aktualisiert werden: "+err.Error())
		return
	}
	writeJSON(w, 200, s.appsMgr.List())
}

func (s *Server) handleVaultStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, s.vault.Status())
}

func (s *Server) handleVaultInit(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := s.vault.Init(req.Password); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, s.vault.Status())
}

func (s *Server) handleVaultUnlock(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Password string `json:"password"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := s.vault.Unlock(req.Password); err != nil {
		writeErr(w, 401, err.Error())
		return
	}
	writeJSON(w, 200, s.vault.Status())
}

func (s *Server) handleVaultLock(w http.ResponseWriter, _ *http.Request) {
	s.vault.Lock()
	writeJSON(w, 200, s.vault.Status())
}

func (s *Server) handleVaultChangePw(w http.ResponseWriter, r *http.Request) {
	var req struct {
		OldPassword string `json:"oldPassword"`
		NewPassword string `json:"newPassword"`
	}
	if err := readJSON(r, &req); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if err := s.vault.ChangePassword(req.OldPassword, req.NewPassword); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleVaultItems(w http.ResponseWriter, _ *http.Request) {
	logins, notes, files, err := s.vault.ListItems()
	if err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{
		"status": s.vault.Status(),
		"logins": logins,
		"notes":  notes,
		"files":  files,
	})
}

func (s *Server) handleVaultUpsertLogin(w http.ResponseWriter, r *http.Request) {
	var item crypto.LoginItem
	if err := readJSON(r, &item); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	saved, err := s.vault.UpsertLogin(item)
	if err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, saved)
}

func (s *Server) handleVaultDeleteLogin(w http.ResponseWriter, r *http.Request) {
	if err := s.vault.DeleteLogin(r.PathValue("id")); err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleVaultUpsertNote(w http.ResponseWriter, r *http.Request) {
	var n crypto.SecretNote
	if err := readJSON(r, &n); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	saved, err := s.vault.UpsertNote(n)
	if err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, saved)
}

func (s *Server) handleVaultDeleteNote(w http.ResponseWriter, r *http.Request) {
	if err := s.vault.DeleteNote(r.PathValue("id")); err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleVaultUploadFile(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeErr(w, 400, "Datei zu groß (max. 64 MB für Tresor-Dateien)")
		return
	}
	f, hdr, err := r.FormFile("file")
	if err != nil {
		writeErr(w, 400, "Keine Datei ausgewählt")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 64<<20))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	meta, err := s.vault.AddFile(hdr.Filename, data)
	if err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, meta)
}

func (s *Server) handleVaultDownloadFile(w http.ResponseWriter, r *http.Request) {
	name, data, err := s.vault.GetFile(r.PathValue("id"))
	if err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, name))
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}

func (s *Server) handleVaultDeleteFile(w http.ResponseWriter, r *http.Request) {
	if err := s.vault.DeleteFile(r.PathValue("id")); err != nil {
		writeErr(w, 403, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (s *Server) handleUpdateStatus(w http.ResponseWriter, _ *http.Request) {
	info, apply := s.updater.State()
	writeJSON(w, 200, map[string]any{
		"currentVersion": version.Version,
		"buildDate":      version.BuildDate,
		"info":           info,
		"apply":          apply,
		"config":         s.cfgStore.Get(),
	})
}

func (s *Server) handleUpdateCheck(w http.ResponseWriter, _ *http.Request) {
	info, _ := s.updater.Check()
	_, apply := s.updater.State()
	writeJSON(w, 200, map[string]any{
		"info":  info,
		"apply": apply,
	})
}

func (s *Server) handleUpdateApply(w http.ResponseWriter, _ *http.Request) {
	info, _ := s.updater.State()
	if info == nil || !info.Available {
		fresh, err := s.updater.Check()
		if err != nil || !fresh.Available {
			writeErr(w, 400, "Keine neuere Version verfügbar")
			return
		}
		info = &fresh
	}
	target := *info
	go func() {
		_ = s.updater.DownloadAndApply(target)
	}()
	writeJSON(w, 200, map[string]bool{"started": true})
}

func (s *Server) handleUpdateUpload(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeErr(w, 400, "Ungültige Update-Datei")
		return
	}
	f, _, err := r.FormFile("file")
	if err != nil {
		writeErr(w, 400, "Keine .exe-Datei gewählt")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 64<<20))
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	if err := s.updater.ApplyLocalFile(data); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}
