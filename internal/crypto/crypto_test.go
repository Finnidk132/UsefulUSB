package crypto

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEncryptDecryptBytes(t *testing.T) {
	orig := []byte("Geheimer Test-Inhalt mit Umlauten äöüß! 🔐")
	pw := "SehrSicher!2026"
	enc, err := EncryptBytes(orig, pw)
	if err != nil {
		t.Fatalf("EncryptBytes failed: %v", err)
	}
	if !strings.HasPrefix(string(enc), FileMagic) {
		t.Fatalf("missing magic header")
	}
	dec, err := DecryptBytes(enc, pw)
	if err != nil {
		t.Fatalf("DecryptBytes failed: %v", err)
	}
	if !bytes.Equal(orig, dec) {
		t.Fatalf("roundtrip mismatch: got %q", dec)
	}
	if _, err := DecryptBytes(enc, "FalschesPasswort"); err == nil {
		t.Fatalf("expected error on wrong password")
	}
	// Tamper detection
	enc[len(enc)-1] ^= 0xFF
	if _, err := DecryptBytes(enc, pw); err == nil {
		t.Fatalf("expected error on tampered ciphertext")
	}
}

func TestEncryptDecryptFile(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "secret.txt")
	want := []byte("Top Secret USB Daten")
	if err := os.WriteFile(src, want, 0o600); err != nil {
		t.Fatal(err)
	}
	encPath, err := EncryptFile(src, "", "pw123456")
	if err != nil {
		t.Fatal(err)
	}
	if encPath != src+".uusbenc" {
		t.Fatalf("unexpected encPath: %s", encPath)
	}
	dst := filepath.Join(dir, "restored.txt")
	if _, err := DecryptFile(encPath, dst, "pw123456"); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(dst)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(want, got) {
		t.Fatalf("file roundtrip mismatch")
	}
}

func TestPasswordGenerator(t *testing.T) {
	res, err := GeneratePassword(PasswordOptions{
		Length:    20,
		Lowercase: true,
		Uppercase: true,
		Digits:    true,
		Symbols:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Password) != 20 {
		t.Fatalf("expected length 20, got %d", len(res.Password))
	}
	if res.Score < 3 {
		t.Fatalf("expected strong password score >= 3, got %d (%f bits)", res.Score, res.Entropy)
	}

	pp, err := GeneratePassphrase(4, "-", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(strings.Split(pp.Password, "-")) != 5 {
		t.Fatalf("expected 5 parts in passphrase, got %q", pp.Password)
	}
}

func TestVaultLifecycle(t *testing.T) {
	dir := t.TempDir()
	v := NewVault(filepath.Join(dir, "vault.uusb"), filepath.Join(dir, "Vault"), 10)
	if st := v.Status(); st.Initialized || st.Unlocked {
		t.Fatalf("fresh vault should be uninitialized and locked")
	}
	if err := v.Init("Master!2026"); err != nil {
		t.Fatal(err)
	}
	login, err := v.UpsertLogin(LoginItem{Title: "GitHub", Username: "finn", Password: "secret", URL: "https://github.com"})
	if err != nil {
		t.Fatal(err)
	}
	note, err := v.UpsertNote(SecretNote{Title: "Backup-Codes", Content: "1234-5678"})
	if err != nil {
		t.Fatal(err)
	}
	meta, err := v.AddFile("doc.txt", []byte("vertraulich"))
	if err != nil {
		t.Fatal(err)
	}
	v.Lock()
	if _, _, _, err := v.ListItems(); err == nil {
		t.Fatalf("expected error while locked")
	}
	if err := v.Unlock("wrong"); err == nil {
		t.Fatalf("expected error on wrong password")
	}
	if err := v.Unlock("Master!2026"); err != nil {
		t.Fatal(err)
	}
	logins, notes, files, err := v.ListItems()
	if err != nil || len(logins) != 1 || len(notes) != 1 || len(files) != 1 {
		t.Fatalf("unexpected vault contents: err=%v l=%d n=%d f=%d", err, len(logins), len(notes), len(files))
	}
	// Change master password and verify stored file decrypts under new password
	if err := v.ChangePassword("Master!2026", "NewMaster!999"); err != nil {
		t.Fatal(err)
	}
	v.Lock()
	if err := v.Unlock("NewMaster!999"); err != nil {
		t.Fatal(err)
	}
	name, data, err := v.GetFile(meta.ID)
	if err != nil || name != "doc.txt" || string(data) != "vertraulich" {
		t.Fatalf("file decryption after password change failed: err=%v name=%s data=%s", err, name, data)
	}
	if err := v.DeleteLogin(login.ID); err != nil {
		t.Fatal(err)
	}
	if err := v.DeleteNote(note.ID); err != nil {
		t.Fatal(err)
	}
	if err := v.DeleteFile(meta.ID); err != nil {
		t.Fatal(err)
	}
}
