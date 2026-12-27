//go:build windows

package maint

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"syscall"

	"github.com/Finnidk132/UsefulUSB/internal/portable"
)

func hideCmdWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

func platformTempDirs() []CleanTarget {
	var list []CleanTarget
	if tmp := os.TempDir(); tmp != "" {
		list = append(list, CleanTarget{ID: "user_temp", Name: "Benutzer-Temp (%TEMP%)", Path: tmp})
	}
	local := os.Getenv("LOCALAPPDATA")
	if local != "" {
		list = append(list,
			CleanTarget{ID: "local_temp", Name: "AppData Local Temp", Path: filepath.Join(local, "Temp")},
			CleanTarget{ID: "inet_cache", Name: "Windows Internet-Cache", Path: filepath.Join(local, "Microsoft", "Windows", "INetCache")},
			CleanTarget{ID: "crash_dumps", Name: "Absturzberichte (CrashDumps)", Path: filepath.Join(local, "CrashDumps")},
		)
	}
	return list
}

// AutostartItem represents a Windows startup entry.
type AutostartItem struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Command  string `json:"command"`
	Location string `json:"location"` // hkcu, startup_folder, hklm
	Enabled  bool   `json:"enabled"`
	Editable bool   `json:"editable"`
}

type disabledAutostartStore struct {
	Items []AutostartItem `json:"items"`
}

func loadDisabled(path string) []AutostartItem {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var st disabledAutostartStore
	_ = json.Unmarshal(b, &st)
	return st.Items
}

func saveDisabled(path string, items []AutostartItem) error {
	b, err := json.MarshalIndent(disabledAutostartStore{Items: items}, "", "  ")
	if err != nil {
		return err
	}
	return portable.AtomicWriteFile(path, b, 0o600)
}

func runHidden(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	hideCmdWindow(cmd)
	var out bytes.Buffer
	cmd.Stdout = &out
	err := cmd.Run()
	return out.String(), err
}

func queryRegRun(keyPath, loc string, editable bool) []AutostartItem {
	out, err := runHidden("reg.exe", "query", keyPath)
	if err != nil {
		return nil
	}
	var items []AutostartItem
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "HKEY_") {
			continue
		}
		// Format: Name    REG_SZ    Value
		idx := strings.Index(line, "    REG_")
		if idx == -1 {
			continue
		}
		name := strings.TrimSpace(line[:idx])
		rest := strings.TrimSpace(line[idx:])
		fields := strings.SplitN(rest, "    ", 2)
		if len(fields) < 2 {
			continue
		}
		val := strings.TrimSpace(fields[1])
		items = append(items, AutostartItem{
			ID:       loc + ":" + name,
			Name:     name,
			Command:  val,
			Location: loc,
			Enabled:  true,
			Editable: editable,
		})
	}
	return items
}

// ListAutostart returns HKCU Run, user Startup folder, HKLM Run (read-only), and disabled items.
func ListAutostart(disabledStorePath string) []AutostartItem {
	var items []AutostartItem
	items = append(items, queryRegRun(`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "hkcu", true)...)
	items = append(items, queryRegRun(`HKLM\Software\Microsoft\Windows\CurrentVersion\Run`, "hklm", false)...)
	if appdata := os.Getenv("APPDATA"); appdata != "" {
		startup := filepath.Join(appdata, "Microsoft", "Windows", "Start Menu", "Programs", "Startup")
		if entries, err := os.ReadDir(startup); err == nil {
			for _, e := range entries {
				if e.IsDir() || strings.EqualFold(e.Name(), "desktop.ini") {
					continue
				}
				full := filepath.Join(startup, e.Name())
				items = append(items, AutostartItem{
					ID:       "startup_folder:" + e.Name(),
					Name:     e.Name(),
					Command:  full,
					Location: "startup_folder",
					Enabled:  true,
					Editable: true,
				})
			}
		}
	}
	for _, d := range loadDisabled(disabledStorePath) {
		d.Enabled = false
		d.Editable = true
		items = append(items, d)
	}
	return items
}

// ToggleAutostart enables or disables a user-level autostart item without admin rights.
func ToggleAutostart(disabledStorePath, id string, enable bool) error {
	disabled := loadDisabled(disabledStorePath)
	if !enable {
		// Find active item
		var target *AutostartItem
		for _, it := range ListAutostart(disabledStorePath) {
			if it.ID == id && it.Enabled {
				cp := it
				target = &cp
				break
			}
		}
		if target == nil {
			return errors.New("Eintrag nicht gefunden")
		}
		if !target.Editable {
			return errors.New("System-Autostart erfordert Administratorrechte (nur lesbar)")
		}
		switch target.Location {
		case "hkcu":
			if _, err := runHidden("reg.exe", "delete", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", target.Name, "/f"); err != nil {
				return fmt.Errorf("Konnte HKCU-Eintrag nicht deaktivieren: %w", err)
			}
		case "startup_folder":
			dst := target.Command + ".disabled"
			if err := os.Rename(target.Command, dst); err != nil {
				return err
			}
			target.Command = dst
		default:
			return errors.New("Nicht unterstützter Autostart-Typ")
		}
		target.Enabled = false
		disabled = append(disabled, *target)
		return saveDisabled(disabledStorePath, disabled)
	}

	// Re-enable from disabled store
	var target *AutostartItem
	var rest []AutostartItem
	for _, d := range disabled {
		if d.ID == id {
			cp := d
			target = &cp
		} else {
			rest = append(rest, d)
		}
	}
	if target == nil {
		return errors.New("Deaktivierter Eintrag nicht gefunden")
	}
	switch target.Location {
	case "hkcu":
		if _, err := runHidden("reg.exe", "add", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", target.Name, "/t", "REG_SZ", "/d", target.Command, "/f"); err != nil {
			return fmt.Errorf("Konnte HKCU-Eintrag nicht aktivieren: %w", err)
		}
	case "startup_folder":
		orig := strings.TrimSuffix(target.Command, ".disabled")
		if err := os.Rename(target.Command, orig); err != nil {
			return err
		}
	}
	return saveDisabled(disabledStorePath, rest)
}

// ProcessInfo represents a running Windows process.
type ProcessInfo struct {
	Name   string `json:"name"`
	PID    int    `json:"pid"`
	MemKB  int64  `json:"memKB"`
	MemStr string `json:"memStr"`
}

// ListProcesses returns running processes sorted by RAM usage descending.
func ListProcesses() ([]ProcessInfo, error) {
	out, err := runHidden("tasklist.exe", "/FO", "CSV", "/NH")
	if err != nil {
		return nil, err
	}
	r := csv.NewReader(strings.NewReader(out))
	records, _ := r.ReadAll()
	var procs []ProcessInfo
	for _, rec := range records {
		if len(rec) < 5 {
			continue
		}
		pid, _ := strconv.Atoi(strings.TrimSpace(rec[1]))
		memRaw := rec[4]
		digits := strings.Map(func(c rune) rune {
			if c >= '0' && c <= '9' {
				return c
			}
			return -1
		}, memRaw)
		memKB, _ := strconv.ParseInt(digits, 10, 64)
		procs = append(procs, ProcessInfo{
			Name:   rec[0],
			PID:    pid,
			MemKB:  memKB,
			MemStr: strings.TrimSpace(rec[4]),
		})
	}
	sort.Slice(procs, func(i, j int) bool { return procs[i].MemKB > procs[j].MemKB })
	if len(procs) > 150 {
		procs = procs[:150]
	}
	return procs, nil
}

// KillProcess terminates a process owned by the current user by PID.
func KillProcess(pid int) error {
	if pid <= 4 {
		return errors.New("Systemprozess kann nicht beendet werden")
	}
	_, err := runHidden("taskkill.exe", "/PID", strconv.Itoa(pid), "/F")
	return err
}

// ConnectionInfo represents an active TCP/UDP socket.
type ConnectionInfo struct {
	Proto  string `json:"proto"`
	Local  string `json:"local"`
	Remote string `json:"remote"`
	State  string `json:"state"`
	PID    string `json:"pid"`
}

// ListConnections returns active TCP/UDP connections via netstat -ano.
func ListConnections() ([]ConnectionInfo, error) {
	out, err := runHidden("netstat.exe", "-ano")
	if err != nil {
		return nil, err
	}
	var conns []ConnectionInfo
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		proto := fields[0]
		if proto != "TCP" && proto != "UDP" {
			continue
		}
		ci := ConnectionInfo{
			Proto:  proto,
			Local:  fields[1],
			Remote: fields[2],
		}
		if proto == "TCP" && len(fields) >= 5 {
			ci.State = fields[3]
			ci.PID = fields[4]
		} else if len(fields) >= 4 {
			ci.PID = fields[3]
		}
		conns = append(conns, ci)
		if len(conns) >= 250 {
			break
		}
	}
	return conns, nil
}

// WiFiInfo aggregates active WiFi connection details and saved profiles.
type WiFiInfo struct {
	Connected bool            `json:"connected"`
	SSID      string          `json:"ssid"`
	Signal    string          `json:"signal"`
	Channel   string          `json:"channel"`
	Radio     string          `json:"radio"`
	Auth      string          `json:"auth"`
	Profiles  []WiFiProfile   `json:"profiles"`
	Raw       string          `json:"raw,omitempty"`
}

// WiFiProfile describes a saved Windows WLAN profile.
type WiFiProfile struct {
	Name string `json:"name"`
	Key  string `json:"key"`
}

// GetWiFiInfo reads current WLAN connection and saved profiles using netsh.
func GetWiFiInfo() WiFiInfo {
	info := WiFiInfo{Profiles: []WiFiProfile{}}
	out, err := runHidden("netsh.exe", "wlan", "show", "interfaces")
	if err == nil {
		info.Raw = strings.TrimSpace(out)
		for _, line := range strings.Split(out, "\n") {
			kv := strings.SplitN(line, ":", 2)
			if len(kv) != 2 {
				continue
			}
			k := strings.ToLower(strings.TrimSpace(kv[0]))
			v := strings.TrimSpace(kv[1])
			switch {
			case k == "state" || k == "status":
				if strings.Contains(strings.ToLower(v), "connected") || strings.Contains(strings.ToLower(v), "verbunden") {
					info.Connected = true
				}
			case k == "ssid":
				info.SSID = v
			case k == "signal":
				info.Signal = v
			case k == "channel" || k == "kanal":
				info.Channel = v
			case strings.Contains(k, "radio") || strings.Contains(k, "funktyp"):
				info.Radio = v
			case strings.Contains(k, "authentication") || strings.Contains(k, "authentifizierung"):
				info.Auth = v
			}
		}
	}
	pout, err := runHidden("netsh.exe", "wlan", "show", "profiles")
	if err == nil {
		for _, line := range strings.Split(pout, "\n") {
			if strings.Contains(line, ":") {
				parts := strings.SplitN(line, ":", 2)
				k := strings.ToLower(strings.TrimSpace(parts[0]))
				if strings.Contains(k, "profile") || strings.Contains(k, "profil") {
					name := strings.TrimSpace(parts[1])
					if name == "" {
						continue
					}
					keyVal := ""
					kout, kerr := runHidden("netsh.exe", "wlan", "show", "profile", "name="+name, "key=clear")
					if kerr == nil {
						for _, kl := range strings.Split(kout, "\n") {
							kkl := strings.ToLower(kl)
							if strings.Contains(kkl, "key content") || strings.Contains(kkl, "schlüsselinhalt") {
								if kp := strings.SplitN(kl, ":", 2); len(kp) == 2 {
									keyVal = strings.TrimSpace(kp[1])
								}
							}
						}
					}
					info.Profiles = append(info.Profiles, WiFiProfile{Name: name, Key: keyVal})
					if len(info.Profiles) >= 40 {
						break
					}
				}
			}
		}
	}
	return info
}
