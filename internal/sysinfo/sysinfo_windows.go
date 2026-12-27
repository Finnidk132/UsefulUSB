//go:build windows

package sysinfo

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	procGetLogicalDrives     = kernel32.NewProc("GetLogicalDrives")
	procGetDriveTypeW        = kernel32.NewProc("GetDriveTypeW")
	procGetVolumeInfoW       = kernel32.NewProc("GetVolumeInformationW")
	procGetDiskFreeSpaceExW  = kernel32.NewProc("GetDiskFreeSpaceExW")
	procGlobalMemoryStatusEx = kernel32.NewProc("GlobalMemoryStatusEx")
)

type memoryStatusEx struct {
	dwLength                uint32
	dwMemoryLoad            uint32
	ullTotalPhys            uint64
	ullAvailPhys            uint64
	ullTotalPageFile        uint64
	ullAvailPageFile        uint64
	ullTotalVirtual         uint64
	ullAvailVirtual         uint64
	ullAvailExtendedVirtual uint64
}

const (
	driveRemovable = 2
	driveFixed     = 3
	driveRemote    = 4
	driveCDROM     = 5
)

func getDriveType(root string) uint32 {
	ptr, err := syscall.UTF16PtrFromString(root)
	if err != nil {
		return 0
	}
	r, _, _ := procGetDriveTypeW.Call(uintptr(unsafe.Pointer(ptr)))
	return uint32(r)
}

func getDriveInfo(root string) (DriveInfo, bool) {
	dtype := getDriveType(root)
	if dtype <= 1 {
		return DriveInfo{}, false
	}
	di := DriveInfo{Path: root}
	switch dtype {
	case driveRemovable:
		di.Type = "removable"
		di.IsRemovable = true
	case driveFixed:
		di.Type = "fixed"
	case driveRemote:
		di.Type = "network"
	case driveCDROM:
		di.Type = "optical"
	default:
		di.Type = "other"
	}

	rootPtr, _ := syscall.UTF16PtrFromString(root)
	volName := make([]uint16, 261)
	fsName := make([]uint16, 261)
	r, _, _ := procGetVolumeInfoW.Call(
		uintptr(unsafe.Pointer(rootPtr)),
		uintptr(unsafe.Pointer(&volName[0])),
		uintptr(len(volName)),
		0, 0, 0,
		uintptr(unsafe.Pointer(&fsName[0])),
		uintptr(len(fsName)),
	)
	if r != 0 {
		di.Label = syscall.UTF16ToString(volName)
		di.FileSystem = syscall.UTF16ToString(fsName)
	}

	var freeAvail, totalBytes, totalFree uint64
	r2, _, _ := procGetDiskFreeSpaceExW.Call(
		uintptr(unsafe.Pointer(rootPtr)),
		uintptr(unsafe.Pointer(&freeAvail)),
		uintptr(unsafe.Pointer(&totalBytes)),
		uintptr(unsafe.Pointer(&totalFree)),
	)
	if r2 != 0 && totalBytes > 0 {
		di.TotalBytes = totalBytes
		di.FreeBytes = freeAvail
		di.UsedBytes = totalBytes - freeAvail
		di.UsedPercent = float64(di.UsedBytes) * 100.0 / float64(totalBytes)
	}
	return di, true
}

// ListDrives returns all accessible logical drives on Windows.
func ListDrives() []DriveInfo {
	mask, _, _ := procGetLogicalDrives.Call()
	var out []DriveInfo
	for i := 0; i < 26; i++ {
		if mask&(1<<uint(i)) == 0 {
			continue
		}
		root := fmt.Sprintf("%c:\\", 'A'+i)
		if di, ok := getDriveInfo(root); ok {
			out = append(out, di)
		}
	}
	return out
}

// ListRemovableDrives returns removable USB drives (DRIVE_REMOVABLE).
func ListRemovableDrives() []DriveInfo {
	var out []DriveInfo
	for _, d := range ListDrives() {
		if d.IsRemovable {
			out = append(out, d)
		}
	}
	return out
}

// DriveUsage returns space usage for the drive containing path.
func DriveUsage(path string) (DriveInfo, bool) {
	if len(path) >= 2 && path[1] == ':' {
		return getDriveInfo(fmt.Sprintf("%c:\\", path[0]))
	}
	return DriveInfo{}, false
}

// Collect gathers full Windows system info without popping up any console window.
func Collect() *SystemOverview {
	host, _ := os.Hostname()
	user := os.Getenv("USERNAME")
	ov := &SystemOverview{
		Hostname:    host,
		OS:          "Windows",
		Arch:        runtime.GOARCH,
		CPUCores:    runtime.NumCPU(),
		Username:    user,
		Drives:      ListDrives(),
		Adapters:    collectAdapters(),
		CollectedAt: nowISO(),
	}

	var ms memoryStatusEx
	ms.dwLength = uint32(unsafe.Sizeof(ms))
	if r, _, _ := procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&ms))); r != 0 {
		ov.RAMTotal = ms.ullTotalPhys
		ov.RAMFree = ms.ullAvailPhys
		ov.RAMUsed = ms.ullTotalPhys - ms.ullAvailPhys
	}

	// Query rich hardware details using a single hidden PowerShell call.
	script := `
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
$cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$gpu = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object -First 1
$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$up = ''
if ($os -and $os.LastBootUpTime) {
  $span = (Get-Date) - $os.LastBootUpTime
  $up = ('{0}d {1}h {2}m' -f $span.Days, $span.Hours, $span.Minutes)
}
@{
  os = if($os){ $os.Caption } else { 'Windows' }
  osVer = if($os){ "$($os.Version) (Build $($os.BuildNumber))" } else { '' }
  cpu = if($cpu){ $cpu.Name.Trim() } else { '' }
  gpu = if($gpu){ $gpu.Name.Trim() } else { '' }
  uptime = $up
  batPresent = [bool]$bat
  batPct = if($bat){ [int]$bat.EstimatedChargeRemaining } else { 0 }
  batCharging = if($bat){ $bat.BatteryStatus -eq 2 } else { $false }
} | ConvertTo-Json -Compress
`
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	var out bytes.Buffer
	cmd.Stdout = &out
	done := make(chan error, 1)
	if err := cmd.Start(); err == nil {
		go func() { done <- cmd.Wait() }()
		select {
		case err := <-done:
			if err == nil {
				var ps struct {
					OS          string `json:"os"`
					OSVer       string `json:"osVer"`
					CPU         string `json:"cpu"`
					GPU         string `json:"gpu"`
					Uptime      string `json:"uptime"`
					BatPresent  bool   `json:"batPresent"`
					BatPct      int    `json:"batPct"`
					BatCharging bool   `json:"batCharging"`
				}
				if json.Unmarshal(bytes.TrimSpace(out.Bytes()), &ps) == nil {
					if ps.OS != "" {
						ov.OS = ps.OS
					}
					ov.OSVersion = ps.OSVer
					ov.CPUName = ps.CPU
					ov.GPUName = ps.GPU
					ov.Uptime = ps.Uptime
					ov.Battery = BatteryInfo{
						Present:  ps.BatPresent,
						Percent:  ps.BatPct,
						Charging: ps.BatCharging,
					}
				}
			}
		case <-time.After(6 * time.Second):
			_ = cmd.Process.Kill()
		}
	}
	return ov
}
