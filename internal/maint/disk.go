package maint

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
)

// DiskEntry describes a folder or file in the disk space breakdown.
type DiskEntry struct {
	Name      string  `json:"name"`
	Path      string  `json:"path"`
	IsDir     bool    `json:"isDir"`
	Size      int64   `json:"size"`
	FileCount int     `json:"fileCount"`
	Percent   float64 `json:"percent"`
}

// DiskReport summarizes space usage for a directory.
type DiskReport struct {
	Root       string      `json:"root"`
	TotalSize  int64       `json:"totalSize"`
	TotalFiles int         `json:"totalFiles"`
	Entries    []DiskEntry `json:"entries"`
	TopFiles   []DiskEntry `json:"topFiles"`
	Truncated  bool        `json:"truncated"`
}

// AnalyzeDisk computes sizes of immediate children and top largest files beneath root.
func AnalyzeDisk(root string, maxFiles int) (*DiskReport, error) {
	if root == "" {
		return nil, errors.New("Pfad darf nicht leer sein")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, errors.New("Der angegebene Pfad ist kein Ordner")
	}
	if maxFiles <= 0 {
		maxFiles = 50000
	}

	children, err := os.ReadDir(abs)
	if err != nil {
		return nil, err
	}

	report := &DiskReport{Root: abs}
	var allFiles []DiskEntry
	scanned := 0

	for _, ch := range children {
		full := filepath.Join(abs, ch.Name())
		if ch.Type()&os.ModeSymlink != 0 {
			continue
		}
		if !ch.IsDir() {
			fi, err := ch.Info()
			if err != nil {
				continue
			}
			sz := fi.Size()
			report.TotalSize += sz
			report.TotalFiles++
			scanned++
			de := DiskEntry{Name: ch.Name(), Path: full, IsDir: false, Size: sz, FileCount: 1}
			report.Entries = append(report.Entries, de)
			allFiles = append(allFiles, de)
			continue
		}

		var dirSize int64
		var dirCount int
		_ = filepath.WalkDir(full, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return nil
			}
			if d.Type()&os.ModeSymlink != 0 {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.IsDir() {
				return nil
			}
			scanned++
			if scanned > maxFiles {
				report.Truncated = true
				return fs.SkipAll
			}
			fi, err := d.Info()
			if err != nil {
				return nil
			}
			sz := fi.Size()
			dirSize += sz
			dirCount++
			allFiles = append(allFiles, DiskEntry{Name: d.Name(), Path: p, IsDir: false, Size: sz, FileCount: 1})
			return nil
		})
		report.TotalSize += dirSize
		report.TotalFiles += dirCount
		report.Entries = append(report.Entries, DiskEntry{
			Name:      ch.Name(),
			Path:      full,
			IsDir:     true,
			Size:      dirSize,
			FileCount: dirCount,
		})
		if report.Truncated {
			break
		}
	}

	sort.Slice(report.Entries, func(i, j int) bool { return report.Entries[i].Size > report.Entries[j].Size })
	for i := range report.Entries {
		if report.TotalSize > 0 {
			report.Entries[i].Percent = float64(report.Entries[i].Size) * 100.0 / float64(report.TotalSize)
		}
	}
	if len(report.Entries) > 60 {
		report.Entries = report.Entries[:60]
	}

	sort.Slice(allFiles, func(i, j int) bool { return allFiles[i].Size > allFiles[j].Size })
	if len(allFiles) > 25 {
		allFiles = allFiles[:25]
	}
	for i := range allFiles {
		if report.TotalSize > 0 {
			allFiles[i].Percent = float64(allFiles[i].Size) * 100.0 / float64(report.TotalSize)
		}
	}
	report.TopFiles = allFiles
	return report, nil
}
