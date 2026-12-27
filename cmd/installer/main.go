package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/Finnidk132/UsefulUSB/internal/apps"
	"github.com/Finnidk132/UsefulUSB/internal/launcher"
	"github.com/Finnidk132/UsefulUSB/internal/portable"
	"github.com/Finnidk132/UsefulUSB/internal/sysinfo"
	"github.com/Finnidk132/UsefulUSB/internal/version"
)

//go:embed web/*
var wizardFS embed.FS

//go:embed payload/UsefulUSB.exe.gz
var payloadExeGZ []byte

//go:embed payload/icon.ico
var payloadIcon []byte

type installState struct {
	mu       sync.RWMutex
	running  bool
	done     bool
	errMsg   string
	progress int
	logs     []string
	destDir  string
	exePath  string
}

func (is *installState) reset() {
	is.mu.Lock()
	is.running = true
	is.done = false
	is.errMsg = ""
	is.progress = 0
	is.logs = []string{}
	is.mu.Unlock()
}

func (is *installState) log(pct int, msg string) {
	is.mu.Lock()
	if pct >= 0 {
		is.progress = pct
	}
	is.logs = append(is.logs, fmt.Sprintf("[%s] %s", time.Now().Format("15:04:05"), msg))
	is.mu.Unlock()
}

func (is *installState) finish(dest, exe string, err error) {
	is.mu.Lock()
	is.running = false
	is.destDir = dest
	is.exePath = exe
	if err != nil {
		is.errMsg = err.Error()
		is.logs = append(is.logs, "[FEHLER] "+err.Error())
	} else {
		is.done = true
		is.progress = 100
		is.logs = append(is.logs, "[FERTIG] UsefulUSB wurde erfolgreich auf deinem USB-Stick eingerichtet!")
	}
	is.mu.Unlock()
}

func (is *installState) snapshot() map[string]any {
	is.mu.RLock()
	defer is.mu.RUnlock()
	return map[string]any{
		"running":  is.running,
		"done":     is.done,
		"error":    is.errMsg,
		"progress": is.progress,
		"logs":     append([]string(nil), is.logs...),
		"destDir":  is.destDir,
		"exePath":  is.exePath,
	}
}

func main() {
	portFlag := flag.Int("port", 0, "TCP port on 127.0.0.1 (0 = random)")
	noBrowser := flag.Bool("no-browser", false, "Do not launch browser window")
	noAutoShutdown := flag.Bool("no-autoshutdown", false, "Disable auto-shutdown")
	flag.Parse()

	token := launcher.RandomToken()
	ist := &installState{}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	validTok := func(t string) bool {
		return len(t) == len(token) && subtle.ConstantTimeCompare([]byte(t), []byte(token)) == 1
	}

	mux := http.NewServeMux()
	subFS, err := fs.Sub(wizardFS, "web")
	if err != nil {
		panic(err)
	}
	fileSrv := http.FileServer(http.FS(subFS))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if q := r.URL.Query().Get("token"); q != "" && validTok(q) {
			http.SetCookie(w, &http.Cookie{
				Name:     "uusb_inst_tok",
				Value:    token,
				Path:     "/",
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
			if r.URL.Path == "/" {
				http.Redirect(w, r, "/", http.StatusFound)
				return
			}
		}
		fileSrv.ServeHTTP(w, r)
	})

	api := http.NewServeMux()
	api.HandleFunc("GET /api/info", func(w http.ResponseWriter, _ *http.Request) {
		var cat apps.Catalog
		_ = json.Unmarshal(apps.EmbeddedCatalog(), &cat)
		writeJSON(w, 200, map[string]any{
			"version":   version.Version,
			"removable": sysinfo.ListRemovableDrives(),
			"allDrives": sysinfo.ListDrives(),
			"catalog":   cat.Apps,
		})
	})

	api.HandleFunc("GET /api/drives", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{
			"removable": sysinfo.ListRemovableDrives(),
			"allDrives": sysinfo.ListDrives(),
		})
	})

	api.HandleFunc("POST /api/install", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			TargetPath        string   `json:"targetPath"`
			UseSubfolder      bool     `json:"useSubfolder"`
			StickName         string   `json:"stickName"`
			WriteIcon         bool     `json:"writeIcon"`
			AutoUpdateCheck   bool     `json:"autoUpdateCheck"`
			AutoUpdateInstall bool     `json:"autoUpdateInstall"`
			SelectedApps      []string `json:"selectedApps"`
		}
		defer r.Body.Close()
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		if strings.TrimSpace(req.TargetPath) == "" {
			writeJSON(w, 400, map[string]string{"error": "Bitte wähle ein Ziellaufwerk oder einen Ordner."})
			return
		}
		ist.reset()
		go runInstall(ist, req.TargetPath, req.UseSubfolder, req.StickName, req.WriteIcon, req.AutoUpdateCheck, req.AutoUpdateInstall, req.SelectedApps)
		writeJSON(w, 200, map[string]bool{"started": true})
	})

	api.HandleFunc("GET /api/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, ist.snapshot())
	})

	api.HandleFunc("POST /api/launch", func(w http.ResponseWriter, _ *http.Request) {
		snap := ist.snapshot()
		exe, _ := snap["exePath"].(string)
		dest, _ := snap["destDir"].(string)
		if exe == "" {
			writeJSON(w, 400, map[string]string{"error": "Keine Installation abgeschlossen"})
			return
		}
		if runtime.GOOS != "windows" {
			writeJSON(w, 200, map[string]string{"message": "Windows-Start bereit: " + exe})
			return
		}
		cmd := exec.Command(exe)
		cmd.Dir = dest
		if err := cmd.Start(); err != nil {
			writeJSON(w, 500, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
		go func() {
			time.Sleep(400 * time.Millisecond)
			stop()
		}()
	})

	api.HandleFunc("POST /api/close", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]bool{"ok": true})
		go func() {
			time.Sleep(150 * time.Millisecond)
			stop()
		}()
	})

	authWrap := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UsefulUSB-Token")
		if tok == "" {
			if c, err := r.Cookie("uusb_inst_tok"); err == nil {
				tok = c.Value
			}
		}
		if !validTok(tok) {
			writeJSON(w, 401, map[string]string{"error": "Nicht autorisiert"})
			return
		}
		api.ServeHTTP(w, r)
	})
	mux.Handle("/api/", authWrap)

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *portFlag))
	if err != nil {
		fmt.Fprintf(os.Stderr, "Installer Fehler: %v\n", err)
		os.Exit(1)
	}
	httpSrv := &http.Server{Handler: mux}
	go func() { _ = httpSrv.Serve(ln) }()

	url := fmt.Sprintf("http://%s/?token=%s", ln.Addr().String(), token)
	fmt.Printf("UsefulUSB-Installer v%s läuft auf %s\n", version.Version, url)

	var cleanupBrowser = func() {}
	if !*noBrowser {
		cmd, clean := launcher.OpenAppWindow(url, 920, 700, "UsefulUSB_Installer")
		cleanupBrowser = clean
		if cmd != nil && !*noAutoShutdown {
			go func() {
				_ = cmd.Wait()
				time.Sleep(1500 * time.Millisecond)
				stop()
			}()
		}
	}

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	cleanupBrowser()
}

func runInstall(ist *installState, target string, useSub bool, stickName string, writeIcon, autoCheck, autoInstall bool, selected []string) {
	dest := filepath.Clean(strings.TrimSpace(target))
	if useSub {
		dest = filepath.Join(dest, "UsefulUSB")
	}
	ist.log(5, "Zielordner: "+dest)
	if err := os.MkdirAll(dest, 0o755); err != nil {
		ist.finish(dest, "", fmt.Errorf("Zielordner konnte nicht erstellt werden: %w", err))
		return
	}

	paths := portable.ResolvePathsAt(dest)
	ist.log(12, "Erstelle portable Ordnerstruktur (UsefulUSB_Data, PortableApps, Vault) …")
	if err := paths.EnsureDirs(); err != nil {
		ist.finish(dest, "", err)
		return
	}

	ist.log(25, "Entpacke UsefulUSB.exe auf den Stick …")
	exeBytes, err := gunzip(payloadExeGZ)
	if err != nil {
		ist.finish(dest, "", fmt.Errorf("Eingebettetes Paket defekt: %w", err))
		return
	}
	exePath := filepath.Join(dest, "UsefulUSB.exe")
	if err := os.WriteFile(exePath, exeBytes, 0o755); err != nil {
		ist.finish(dest, "", fmt.Errorf("UsefulUSB.exe konnte nicht geschrieben werden: %w", err))
		return
	}
	ist.log(40, fmt.Sprintf("UsefulUSB.exe geschrieben (%.2f MB)", float64(len(exeBytes))/1048576))

	// Save initial portable config
	cs, err := portable.NewConfigStore(paths.ConfigPath)
	if err == nil {
		_, _ = cs.Update(func(c *portable.Config) {
			c.StickName = strings.TrimSpace(stickName)
			c.AutoUpdateCheck = autoCheck
			c.AutoUpdateInstall = autoInstall
		})
	}
	ist.log(50, "Konfiguration UsefulUSB_Data/config.json gespeichert.")

	// Helper Start_UsefulUSB.bat
	bat := "@echo off\r\ncd /d \"%~dp0\"\r\nstart \"\" \"%~dp0UsefulUSB.exe\"\r\n"
	_ = os.WriteFile(filepath.Join(dest, "Start_UsefulUSB.bat"), []byte(bat), 0o644)

	// Stick icon & autorun.inf (only when explicitly enabled)
	if writeIcon && len(payloadIcon) > 0 {
		_ = os.WriteFile(filepath.Join(dest, "icon.ico"), payloadIcon, 0o644)
		// Write autorun.inf at drive root if installing directly to root
		label := strings.TrimSpace(stickName)
		if label == "" {
			label = "UsefulUSB Stick"
		}
		if !useSub {
			autorun := fmt.Sprintf("[autorun]\r\nicon=icon.ico\r\nlabel=%s\r\naction=UsefulUSB starten\r\nopen=UsefulUSB.exe\r\n", label)
			_ = os.WriteFile(filepath.Join(dest, "autorun.inf"), []byte(autorun), 0o644)
			ist.log(58, "USB-Stick-Icon & autorun.inf eingerichtet.")
		} else {
			ist.log(58, "icon.ico im Unterordner UsefulUSB gespeichert.")
		}
	}

	// Optional portable apps download
	if len(selected) > 0 && cs != nil {
		mgr := apps.NewManager(paths, cs)
		for i, id := range selected {
			pct := 62 + int(float64(i)*35.0/float64(len(selected)))
			app, ok := mgr.FindCatalogApp(id)
			if !ok {
				continue
			}
			ist.log(pct, fmt.Sprintf("Lade & installiere %s …", app.Name))
			if err := mgr.InstallSync(app); err != nil {
				ist.log(pct, fmt.Sprintf("Warnung: %s übersprungen (%v)", app.Name, err))
			} else {
				ist.log(pct+2, fmt.Sprintf("✓ %s installiert.", app.Name))
			}
		}
	}

	ist.finish(dest, exePath, nil)
}

func gunzip(data []byte) ([]byte, error) {
	gr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer gr.Close()
	return io.ReadAll(gr)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
