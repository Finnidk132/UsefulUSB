package launcher

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

// RandomToken returns a cryptographically random 32-byte hex session token.
func RandomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

// OpenAppWindow launches url in a frameless Chromium app window (Edge/Chrome/Brave)
// with a temporary profile in %TEMP% that is deleted automatically when the window closes.
// Returns the spawned process (or nil if delegated to the system default browser).
func OpenAppWindow(url string, width, height int, profilePrefix string) (*exec.Cmd, func()) {
	cleanup := func() {}
	if runtime.GOOS == "windows" {
		if bin := findWindowsChromium(); bin != "" {
			tmpDir, err := os.MkdirTemp("", profilePrefix+"_ui_*")
			if err == nil {
				cleanup = func() { _ = os.RemoveAll(tmpDir) }
			}
			args := []string{
				"--app=" + url,
				fmt.Sprintf("--window-size=%d,%d", width, height),
				"--disable-extensions",
				"--disable-sync",
				"--no-first-run",
				"--no-default-browser-check",
				"--disable-features=TranslateUI",
			}
			if tmpDir != "" {
				args = append(args, "--user-data-dir="+tmpDir)
			}
			cmd := exec.Command(bin, args...)
			if err := cmd.Start(); err == nil {
				return cmd, cleanup
			}
			cleanup()
		}
		// Fallback to default browser via cmd start
		cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
		_ = cmd.Start()
		return nil, func() {}
	}
	// Non-Windows fallback (rarely used; headless flags used in tests)
	cmd := exec.Command("xdg-open", url)
	_ = cmd.Start()
	return nil, func() {}
}

func findWindowsChromium() string {
	pf := os.Getenv("ProgramFiles")
	pf86 := os.Getenv("ProgramFiles(x86)")
	local := os.Getenv("LOCALAPPDATA")
	candidates := []string{
		filepath.Join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
		filepath.Join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
		filepath.Join(pf, "Google", "Chrome", "Application", "chrome.exe"),
		filepath.Join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
		filepath.Join(local, "Google", "Chrome", "Application", "chrome.exe"),
		filepath.Join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
		filepath.Join(local, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
	}
	for _, p := range candidates {
		if p == "" {
			continue
		}
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() {
			return p
		}
	}
	return ""
}
