//go:build !windows

package sysinfo

import (
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
)

// ListDrives returns mounted filesystem info (Linux/macOS fallback for tests & preview).
func ListDrives() []DriveInfo {
	var out []DriveInfo
	if di, ok := DriveUsage("/"); ok {
		di.Label = "System-Laufwerk"
		di.Type = "fixed"
		out = append(out, di)
	}
	if mock := os.Getenv("USEFULUSB_MOCK_USB"); mock != "" {
		if di, ok := DriveUsage(mock); ok {
			di.Path = mock
			di.Label = "USB-Stick (Demo)"
			di.Type = "removable"
			di.IsRemovable = true
			out = append(out, di)
		}
	}
	return out
}

// ListRemovableDrives returns removable USB drives (or mock dir when USEFULUSB_MOCK_USB is set).
func ListRemovableDrives() []DriveInfo {
	var out []DriveInfo
	for _, d := range ListDrives() {
		if d.IsRemovable {
			out = append(out, d)
		}
	}
	return out
}

// DriveUsage returns filesystem usage for the mount containing path.
func DriveUsage(path string) (DriveInfo, bool) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return DriveInfo{}, false
	}
	total := st.Blocks * uint64(st.Bsize)
	free := st.Bavail * uint64(st.Bsize)
	used := uint64(0)
	if total > free {
		used = total - free
	}
	pct := 0.0
	if total > 0 {
		pct = float64(used) * 100.0 / float64(total)
	}
	return DriveInfo{
		Path:        path,
		FileSystem:  "posix",
		Type:        "fixed",
		TotalBytes:  total,
		FreeBytes:   free,
		UsedBytes:   used,
		UsedPercent: pct,
	}, true
}

// Collect gathers system info on non-Windows systems (for testing and preview).
func Collect() *SystemOverview {
	host, _ := os.Hostname()
	user := os.Getenv("USER")
	ov := &SystemOverview{
		Hostname:    host,
		OS:          runtime.GOOS,
		OSVersion:   "Linux Fallback (Preview)",
		Arch:        runtime.GOARCH,
		CPUName:     readCPUModel(),
		CPUCores:    runtime.NumCPU(),
		Username:    user,
		Drives:      ListDrives(),
		Adapters:    collectAdapters(),
		CollectedAt: nowISO(),
	}
	total, free := readMemInfo()
	ov.RAMTotal = total
	ov.RAMFree = free
	if total > free {
		ov.RAMUsed = total - free
	}
	if up, err := os.ReadFile("/proc/uptime"); err == nil {
		fields := strings.Fields(string(up))
		if len(fields) > 0 {
			if sec, err := strconv.ParseFloat(fields[0], 64); err == nil {
				d := int(sec) / 86400
				h := (int(sec) % 86400) / 3600
				m := (int(sec) % 3600) / 60
				ov.Uptime = fmt.Sprintf("%dd %dh %dm", d, h, m)
			}
		}
	}
	return ov
}

func readCPUModel() string {
	b, err := os.ReadFile("/proc/cpuinfo")
	if err != nil {
		return runtime.GOARCH
	}
	for _, line := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(line, "model name") {
			if parts := strings.SplitN(line, ":", 2); len(parts) == 2 {
				return strings.TrimSpace(parts[1])
			}
		}
	}
	return runtime.GOARCH
}

func readMemInfo() (total, avail uint64) {
	b, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, 0
	}
	for _, line := range strings.Split(string(b), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		v, err := strconv.ParseUint(fields[1], 10, 64)
		if err != nil {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			total = v * 1024
		case "MemAvailable:":
			avail = v * 1024
		}
	}
	return total, avail
}
