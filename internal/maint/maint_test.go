package maint

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestAnalyzeDiskAndDuplicates(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join(dir, "sub")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	dupData := []byte("Identischer Dateiinhalt fuer Duplikat-Test 1234567890")
	otherData := []byte("Ganz anderer Inhalt!")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), dupData, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sub, "b.txt"), dupData, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "c.txt"), otherData, 0o644); err != nil {
		t.Fatal(err)
	}

	dr, err := AnalyzeDisk(dir, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if dr.TotalFiles != 3 {
		t.Fatalf("expected 3 files, got %d", dr.TotalFiles)
	}
	expectedSize := int64(len(dupData)*2 + len(otherData))
	if dr.TotalSize != expectedSize {
		t.Fatalf("expected size %d, got %d", expectedSize, dr.TotalSize)
	}

	dups, err := FindDuplicates(dir, 1, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if len(dups.DuplicateGroups) != 1 || len(dups.DuplicateGroups[0].Files) != 2 {
		t.Fatalf("expected 1 duplicate group with 2 files, got %+v", dups.DuplicateGroups)
	}
	if dups.TotalReclaim != int64(len(dupData)) {
		t.Fatalf("expected reclaim %d, got %d", len(dupData), dups.TotalReclaim)
	}

	// Refuse deleting outside root
	outside := filepath.Join(t.TempDir(), "keep.txt")
	_ = os.WriteFile(outside, []byte("keep"), 0o644)
	delRes, err := DeleteDuplicates(dir, []string{outside, filepath.Join(sub, "b.txt")})
	if err != nil {
		t.Fatal(err)
	}
	if delRes.DeletedCount != 1 || len(delRes.Errors) != 1 {
		t.Fatalf("unexpected delete result: %+v", delRes)
	}
	if _, err := os.Stat(outside); err != nil {
		t.Fatalf("outside file should not have been deleted")
	}
}

func TestHashBytesAndCompare(t *testing.T) {
	res := HashBytes([]byte("hello"), "text", "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824")
	if !res.Matches || res.Matched != "SHA-256" {
		t.Fatalf("expected SHA-256 match, got %+v", res)
	}
	res2 := HashBytes([]byte("hello"), "text", "deadbeef")
	if res2.Matches {
		t.Fatalf("did not expect match")
	}
}

func TestScanPorts(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	port := ln.Addr().(*net.TCPAddr).Port
	res, err := ScanPorts("127.0.0.1", []int{port}, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 1 || !res[0].Open {
		t.Fatalf("expected port %d open, got %+v", port, res)
	}
	if got := ParsePortList("80, 443, 8000-8002"); len(got) != 5 {
		t.Fatalf("unexpected parsed ports: %v", got)
	}
}
