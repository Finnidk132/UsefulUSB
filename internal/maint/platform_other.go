//go:build !windows

package maint

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

func hideCmdWindow(_ *exec.Cmd) {}

func platformTempDirs() []CleanTarget {
	return []CleanTarget{
		{ID: "user_temp", Name: "Benutzer-Temp (/tmp)", Path: filepath.Join(os.TempDir(), "usefulusb-demo-cache")},
	}
}

// AutostartItem represents a startup entry.
type AutostartItem struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Command  string `json:"command"`
	Location string `json:"location"`
	Enabled  bool   `json:"enabled"`
	Editable bool   `json:"editable"`
}

// ListAutostart returns demo/placeholder info on non-Windows hosts.
func ListAutostart(_ string) []AutostartItem {
	return []AutostartItem{
		{ID: "hkcu:demo", Name: "Nur unter Windows verfügbar", Command: "HKCU\\...\\Run", Location: "hkcu", Enabled: true, Editable: false},
	}
}

// ToggleAutostart is Windows-only.
func ToggleAutostart(_, _ string, _ bool) error {
	return errors.New("Autostart-Verwaltung ist nur unter Windows verfügbar")
}

// ProcessInfo represents a running process.
type ProcessInfo struct {
	Name   string `json:"name"`
	PID    int    `json:"pid"`
	MemKB  int64  `json:"memKB"`
	MemStr string `json:"memStr"`
}

// ListProcesses returns basic process info via ps on Linux/macOS.
func ListProcesses() ([]ProcessInfo, error) {
	out, err := exec.Command("ps", "-eo", "pid,rss,comm", "--sort=-rss").Output()
	if err != nil {
		return nil, err
	}
	var procs []ProcessInfo
	lines := strings.Split(string(out), "\n")
	for i, l := range lines {
		if i == 0 {
			continue
		}
		f := strings.Fields(l)
		if len(f) < 3 {
			continue
		}
		pid, _ := strconv.Atoi(f[0])
		rss, _ := strconv.ParseInt(f[1], 10, 64)
		procs = append(procs, ProcessInfo{
			PID:    pid,
			MemKB:  rss,
			MemStr: strconv.FormatInt(rss/1024, 10) + " MB",
			Name:   f[2],
		})
		if len(procs) >= 100 {
			break
		}
	}
	return procs, nil
}

// KillProcess is guarded to avoid unintended kills outside Windows.
func KillProcess(_ int) error {
	return errors.New("Prozess beenden ist im Windows-Build aktiv")
}

// ConnectionInfo represents an active TCP/UDP connection.
type ConnectionInfo struct {
	Proto  string `json:"proto"`
	Local  string `json:"local"`
	Remote string `json:"remote"`
	State  string `json:"state"`
	PID    string `json:"pid"`
}

// ListConnections returns empty list or ss output on non-Windows hosts.
func ListConnections() ([]ConnectionInfo, error) {
	out, err := exec.Command("ss", "-tun").Output()
	if err != nil {
		return []ConnectionInfo{}, nil
	}
	var conns []ConnectionInfo
	for i, line := range strings.Split(string(out), "\n") {
		if i == 0 {
			continue
		}
		f := strings.Fields(line)
		if len(f) < 5 {
			continue
		}
		conns = append(conns, ConnectionInfo{
			Proto:  strings.ToUpper(f[0]),
			State:  f[1],
			Local:  f[3],
			Remote: f[4],
			PID:    "-",
		})
		if len(conns) >= 100 {
			break
		}
	}
	return conns, nil
}

// WiFiInfo holds WiFi details.
type WiFiInfo struct {
	Connected bool          `json:"connected"`
	SSID      string        `json:"ssid"`
	Signal    string        `json:"signal"`
	Channel   string        `json:"channel"`
	Radio     string        `json:"radio"`
	Auth      string        `json:"auth"`
	Profiles  []WiFiProfile `json:"profiles"`
	Raw       string        `json:"raw,omitempty"`
}

// WiFiProfile describes a saved WLAN profile.
type WiFiProfile struct {
	Name string `json:"name"`
	Key  string `json:"key"`
}

// GetWiFiInfo returns a friendly message on non-Windows hosts.
func GetWiFiInfo() WiFiInfo {
	return WiFiInfo{
		Connected: false,
		Raw:       "WLAN-Profilauslesung ist unter Windows per netsh verfügbar.",
		Profiles:  []WiFiProfile{},
	}
}
