package maint

import (
	"io/fs"
	"os"
	"path/filepath"
)

// CleanTarget describes a safe user-space temporary folder.
type CleanTarget struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Path      string `json:"path"`
	FileCount int    `json:"fileCount"`
	Bytes     int64  `json:"bytes"`
}

// CleanResult summarizes cleanup results.
type CleanResult struct {
	DeletedFiles int      `json:"deletedFiles"`
	FreedBytes   int64    `json:"freedBytes"`
	SkippedFiles int      `json:"skippedFiles"`
	Errors       []string `json:"errors,omitempty"`
}

// ScanTempTargets inspects safe user-context temp folders without deleting anything.
func ScanTempTargets() []CleanTarget {
	candidates := platformTempDirs()
	var out []CleanTarget
	seen := map[string]bool{}
	for _, c := range candidates {
		if c.Path == "" {
			continue
		}
		clean := filepath.Clean(c.Path)
		if seen[clean] {
			continue
		}
		fi, err := os.Stat(clean)
		if err != nil || !fi.IsDir() {
			continue
		}
		seen[clean] = true
		var count int
		var total int64
		_ = filepath.WalkDir(clean, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if d.Type()&os.ModeSymlink != 0 {
				return nil
			}
			if info, err := d.Info(); err == nil {
				count++
				total += info.Size()
			}
			return nil
		})
		out = append(out, CleanTarget{
			ID:        c.ID,
			Name:      c.Name,
			Path:      clean,
			FileCount: count,
			Bytes:     total,
		})
	}
	return out
}

// CleanTempTargets removes files inside the selected safe temp targets, skipping locked files.
func CleanTempTargets(ids []string) CleanResult {
	selected := map[string]bool{}
	for _, id := range ids {
		selected[id] = true
	}
	var res CleanResult
	for _, c := range platformTempDirs() {
		if !selected[c.ID] || c.Path == "" {
			continue
		}
		clean := filepath.Clean(c.Path)
		_ = filepath.WalkDir(clean, func(p string, d fs.DirEntry, err error) error {
			if err != nil || p == clean {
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
			info, err := d.Info()
			if err != nil {
				res.SkippedFiles++
				return nil
			}
			if err := os.Remove(p); err != nil {
				res.SkippedFiles++
				return nil
			}
			res.DeletedFiles++
			res.FreedBytes += info.Size()
			return nil
		})
	}
	return res
}
