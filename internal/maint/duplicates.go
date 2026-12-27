package maint

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// DuplicateFile describes one file inside a duplicate group.
type DuplicateFile struct {
	Path    string `json:"path"`
	Size    int64  `json:"size"`
	ModTime string `json:"modTime"`
}

// DuplicateGroup groups files with identical SHA-256 content.
type DuplicateGroup struct {
	Hash            string          `json:"hash"`
	Size            int64           `json:"size"`
	ReclaimableSize int64           `json:"reclaimableSize"`
	Files           []DuplicateFile `json:"files"`
}

// DuplicateReport summarizes a duplicate scan.
type DuplicateReport struct {
	Root            string           `json:"root"`
	ScannedFiles    int              `json:"scannedFiles"`
	DuplicateGroups []DuplicateGroup `json:"duplicateGroups"`
	TotalReclaim    int64            `json:"totalReclaim"`
}

// FindDuplicates scans root using 3 passes: size -> 4KB prefix SHA-256 -> full SHA-256.
func FindDuplicates(root string, minSize int64, maxFiles int) (*DuplicateReport, error) {
	if root == "" {
		return nil, errors.New("Pfad darf nicht leer sein")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if minSize <= 0 {
		minSize = 1
	}
	if maxFiles <= 0 {
		maxFiles = 40000
	}

	bySize := map[int64][]DuplicateFile{}
	scanned := 0
	err = filepath.WalkDir(abs, func(p string, d fs.DirEntry, walkErr error) error {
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
			return fs.SkipAll
		}
		fi, err := d.Info()
		if err != nil || fi.Size() < minSize {
			return nil
		}
		bySize[fi.Size()] = append(bySize[fi.Size()], DuplicateFile{
			Path:    p,
			Size:    fi.Size(),
			ModTime: fi.ModTime().Format("2006-01-02 15:04"),
		})
		return nil
	})
	if err != nil {
		return nil, err
	}

	// Pass 2: 4KB prefix hash
	byPrefix := map[string][]DuplicateFile{}
	for _, list := range bySize {
		if len(list) < 2 {
			continue
		}
		for _, f := range list {
			h, err := hashFilePrefix(f.Path, 4096)
			if err != nil {
				continue
			}
			key := h + ":" + filepath.Ext(f.Path)
			_ = key
			byPrefix[h] = append(byPrefix[h], f)
		}
	}

	// Pass 3: full SHA-256 hash
	byFull := map[string][]DuplicateFile{}
	for _, list := range byPrefix {
		if len(list) < 2 {
			continue
		}
		for _, f := range list {
			h, err := hashFileFull(f.Path)
			if err != nil {
				continue
			}
			byFull[h] = append(byFull[h], f)
		}
	}

	report := &DuplicateReport{
		Root:            abs,
		ScannedFiles:    scanned,
		DuplicateGroups: []DuplicateGroup{},
	}
	for h, list := range byFull {
		if len(list) < 2 {
			continue
		}
		sort.Slice(list, func(i, j int) bool { return list[i].Path < list[j].Path })
		reclaim := list[0].Size * int64(len(list)-1)
		report.TotalReclaim += reclaim
		report.DuplicateGroups = append(report.DuplicateGroups, DuplicateGroup{
			Hash:            h,
			Size:            list[0].Size,
			ReclaimableSize: reclaim,
			Files:           list,
		})
	}
	sort.Slice(report.DuplicateGroups, func(i, j int) bool {
		return report.DuplicateGroups[i].ReclaimableSize > report.DuplicateGroups[j].ReclaimableSize
	})
	return report, nil
}

func hashFilePrefix(path string, n int64) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.CopyN(h, f, n); err != nil && err != io.EOF {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func hashFileFull(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// DeleteResult reports outcome of safe duplicate deletion.
type DeleteResult struct {
	DeletedCount int      `json:"deletedCount"`
	FreedBytes   int64    `json:"freedBytes"`
	Errors       []string `json:"errors"`
}

// DeleteDuplicates deletes only files strictly contained inside root.
func DeleteDuplicates(root string, paths []string) (DeleteResult, error) {
	if root == "" {
		return DeleteResult{}, errors.New("Stammordner fehlt")
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return DeleteResult{}, err
	}
	cleanRoot := filepath.Clean(absRoot)
	var res DeleteResult
	for _, p := range paths {
		absP, err := filepath.Abs(p)
		if err != nil {
			res.Errors = append(res.Errors, p+": ungültiger Pfad")
			continue
		}
		cleanP := filepath.Clean(absP)
		if !isWithin(cleanRoot, cleanP) || cleanP == cleanRoot {
			res.Errors = append(res.Errors, p+": außerhalb des gescannten Ordners (blockiert)")
			continue
		}
		fi, err := os.Stat(cleanP)
		if err != nil || fi.IsDir() {
			res.Errors = append(res.Errors, p+": nicht gefunden oder ein Ordner")
			continue
		}
		if err := os.Remove(cleanP); err != nil {
			res.Errors = append(res.Errors, p+": "+err.Error())
			continue
		}
		res.DeletedCount++
		res.FreedBytes += fi.Size()
	}
	return res, nil
}

func isWithin(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return false
	}
	return true
}
