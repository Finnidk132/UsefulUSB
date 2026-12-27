package sysinfo

import (
	"encoding/json"
	"fmt"
	"net"
	"runtime"
	"strings"
	"time"
)

// DriveInfo describes a logical drive or USB stick.
type DriveInfo struct {
	Path        string  `json:"path"`
	Label       string  `json:"label"`
	FileSystem  string  `json:"fileSystem"`
	Type        string  `json:"type"` // removable, fixed, network, optical, other
	TotalBytes  uint64  `json:"totalBytes"`
	FreeBytes   uint64  `json:"freeBytes"`
	UsedBytes   uint64  `json:"usedBytes"`
	UsedPercent float64 `json:"usedPercent"`
	IsRemovable bool    `json:"isRemovable"`
}

// NetAdapter describes a local network interface.
type NetAdapter struct {
	Name      string   `json:"name"`
	MAC       string   `json:"mac"`
	Addresses []string `json:"addresses"`
	Up        bool     `json:"up"`
}

// BatteryInfo describes battery status when present.
type BatteryInfo struct {
	Present  bool `json:"present"`
	Percent  int  `json:"percent"`
	Charging bool `json:"charging"`
}

// SystemOverview aggregates PC hardware, OS, storage, and network details.
type SystemOverview struct {
	Hostname    string       `json:"hostname"`
	OS          string       `json:"os"`
	OSVersion   string       `json:"osVersion"`
	Arch        string       `json:"arch"`
	CPUName     string       `json:"cpuName"`
	CPUCores    int          `json:"cpuCores"`
	RAMTotal    uint64       `json:"ramTotal"`
	RAMUsed     uint64       `json:"ramUsed"`
	RAMFree     uint64       `json:"ramFree"`
	GPUName     string       `json:"gpuName"`
	Uptime      string       `json:"uptime"`
	Username    string       `json:"username"`
	Battery     BatteryInfo  `json:"battery"`
	Drives      []DriveInfo  `json:"drives"`
	Adapters    []NetAdapter `json:"adapters"`
	CollectedAt string       `json:"collectedAt"`
}

func collectAdapters() []NetAdapter {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil
	}
	var out []NetAdapter
	for _, inf := range ifaces {
		if inf.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := inf.Addrs()
		var ips []string
		for _, a := range addrs {
			ips = append(ips, a.String())
		}
		if len(ips) == 0 && inf.Flags&net.FlagUp == 0 {
			continue
		}
		out = append(out, NetAdapter{
			Name:      inf.Name,
			MAC:       inf.HardwareAddr.String(),
			Addresses: ips,
			Up:        inf.Flags&net.FlagUp != 0,
		})
	}
	return out
}

// HumanBytes formats byte counts using binary units (KB/MB/GB/TB).
func HumanBytes(b uint64) string {
	const unit = 1024
	if b < unit {
		return fmt.Sprintf("%d B", b)
	}
	div, exp := uint64(unit), 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.2f %ciB", float64(b)/float64(div), "KMGTPE"[exp])
}

// FormatReportJSON formats the overview as pretty JSON.
func (s *SystemOverview) FormatReportJSON() string {
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return "{}"
	}
	return string(b)
}

// FormatReportTXT formats the overview as a clean German text report.
func (s *SystemOverview) FormatReportTXT() string {
	var b strings.Builder
	b.WriteString("=== UsefulUSB System-Info Bericht ===\n")
	fmt.Fprintf(&b, "Erstellt am:     %s\n", s.CollectedAt)
	fmt.Fprintf(&b, "Computername:    %s\n", s.Hostname)
	fmt.Fprintf(&b, "Benutzer:        %s\n", s.Username)
	fmt.Fprintf(&b, "Betriebssystem:  %s (%s)\n", s.OS, s.OSVersion)
	fmt.Fprintf(&b, "Architektur:     %s (%s)\n", s.Arch, runtime.GOARCH)
	fmt.Fprintf(&b, "Prozessor:       %s (%d Kerne/Threads)\n", s.CPUName, s.CPUCores)
	fmt.Fprintf(&b, "Arbeitsspeicher: %s genutzt / %s gesamt (%s frei)\n",
		HumanBytes(s.RAMUsed), HumanBytes(s.RAMTotal), HumanBytes(s.RAMFree))
	if s.GPUName != "" {
		fmt.Fprintf(&b, "Grafikkarte:     %s\n", s.GPUName)
	}
	if s.Uptime != "" {
		fmt.Fprintf(&b, "Laufzeit:        %s\n", s.Uptime)
	}
	if s.Battery.Present {
		status := "Akkubetrieb"
		if s.Battery.Charging {
			status = "Lädt"
		}
		fmt.Fprintf(&b, "Akku:            %d%% (%s)\n", s.Battery.Percent, status)
	}
	b.WriteString("\n--- Laufwerke ---\n")
	for _, d := range s.Drives {
		lbl := d.Label
		if lbl == "" {
			lbl = "(Ohne Namen)"
		}
		fmt.Fprintf(&b, "%-6s %-18s %-8s %-10s %s frei von %s (%.1f%% belegt)\n",
			d.Path, lbl, d.FileSystem, d.Type, HumanBytes(d.FreeBytes), HumanBytes(d.TotalBytes), d.UsedPercent)
	}
	b.WriteString("\n--- Netzwerkadapter ---\n")
	for _, a := range s.Adapters {
		state := "down"
		if a.Up {
			state = "up"
		}
		fmt.Fprintf(&b, "%s [%s] MAC=%s IPs=%s\n", a.Name, state, a.MAC, strings.Join(a.Addresses, ", "))
	}
	return b.String()
}

func nowISO() string {
	return time.Now().Format("2006-01-02 15:04:05")
}
