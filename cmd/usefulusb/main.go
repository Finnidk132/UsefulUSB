package main

import (
	"context"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Finnidk132/UsefulUSB/internal/apps"
	"github.com/Finnidk132/UsefulUSB/internal/crypto"
	"github.com/Finnidk132/UsefulUSB/internal/launcher"
	"github.com/Finnidk132/UsefulUSB/internal/portable"
	"github.com/Finnidk132/UsefulUSB/internal/server"
	"github.com/Finnidk132/UsefulUSB/internal/updater"
	"github.com/Finnidk132/UsefulUSB/internal/version"
)

func main() {
	portFlag := flag.Int("port", 0, "TCP port on 127.0.0.1 (0 = random)")
	noBrowser := flag.Bool("no-browser", false, "Do not launch browser window")
	noAutoShutdown := flag.Bool("no-autoshutdown", false, "Disable heartbeat auto-shutdown")
	updated := flag.Bool("updated", false, "Internal flag after self-update restart")
	flag.Parse()

	_ = *updated

	paths, err := portable.ResolvePaths()
	if err != nil {
		fmt.Fprintf(os.Stderr, "UsefulUSB Fehler: %v\n", err)
		os.Exit(1)
	}
	if err := paths.EnsureDirs(); err != nil {
		fmt.Fprintf(os.Stderr, "Konnte USB-Ordner nicht erstellen: %v\n", err)
		os.Exit(1)
	}

	// Remove leftover UsefulUSB.exe.old from previous auto-update
	updater.CleanupOldBinary(paths.ExePath)

	cfgStore, err := portable.NewConfigStore(paths.ConfigPath)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Konfiguration fehlerhaft: %v\n", err)
		os.Exit(1)
	}
	cfg := cfgStore.Get()

	notesStore := portable.NewNotesStore(paths.NotesPath)
	vault := crypto.NewVault(paths.VaultPath, paths.VaultDir, cfg.VaultAutoLockMin)
	appsMgr := apps.NewManager(paths, cfgStore)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	upd := updater.New(paths, cfgStore, stop)
	token := launcher.RandomToken()

	srvLogic := server.New(token, paths, cfgStore, notesStore, vault, appsMgr, upd, stop)
	addr := fmt.Sprintf("127.0.0.1:%d", *portFlag)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Port konnte nicht geöffnet werden: %v\n", err)
		os.Exit(1)
	}

	httpSrv := &http.Server{
		Handler:      srvLogic.Handler(),
		ReadTimeout:  60 * time.Second,
		WriteTimeout: 120 * time.Second,
	}

	go func() {
		_ = httpSrv.Serve(ln)
	}()

	url := fmt.Sprintf("http://%s/?token=%s", ln.Addr().String(), token)
	fmt.Printf("UsefulUSB v%s läuft auf %s\n", version.Version, url)

	// Background auto-update check
	upd.StartBackgroundCheck()

	var cleanupBrowser func() = func() {}
	if !*noBrowser {
		var cmd *os.Process
		p, clean := launcher.OpenAppWindow(url, 1280, 820, "UsefulUSB")
		cleanupBrowser = clean
		if p != nil {
			cmd = p.Process
		}
		if !*noAutoShutdown {
			// Shut down when the dedicated app window closes (if we spawned Chromium)
			if cmd != nil {
				go func() {
					_, _ = cmd.Wait()
					// Give brief grace period in case Chromium forked a helper process
					time.Sleep(3 * time.Second)
					if time.Since(srvLogic.LastHeartbeat()) > 2500*time.Millisecond {
						stop()
					}
				}()
			}
			// Fallback heartbeat watchdog (closes cleanly if tab closed)
			go func() {
				ticker := time.NewTicker(5 * time.Second)
				defer ticker.Stop()
				for {
					select {
					case <-ctx.Done():
						return
					case <-ticker.C:
						if srvLogic.HadClient() && time.Since(srvLogic.LastHeartbeat()) > 45*time.Second {
							stop()
							return
						}
					}
				}
			}()
		}
	}

	<-ctx.Done()
	vault.Lock()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	cleanupBrowser()
}
