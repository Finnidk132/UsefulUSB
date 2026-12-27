package crypto

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/Finnidk132/UsefulUSB/internal/portable"
)

// LoginItem represents a stored login inside the encrypted vault.
type LoginItem struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Username  string `json:"username"`
	Password  string `json:"password"`
	URL       string `json:"url"`
	Notes     string `json:"notes"`
	UpdatedAt string `json:"updatedAt"`
}

// SecretNote represents a secret note inside the encrypted vault.
type SecretNote struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Content   string `json:"content"`
	UpdatedAt string `json:"updatedAt"`
}

// VaultFileMeta tracks an encrypted file stored in the Vault/ directory.
type VaultFileMeta struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	CreatedAt string `json:"createdAt"`
}

type vaultData struct {
	Logins []LoginItem     `json:"logins"`
	Notes  []SecretNote    `json:"notes"`
	Files  []VaultFileMeta `json:"files"`
}

// VaultStatus describes the current lock state of the vault.
type VaultStatus struct {
	Initialized     bool `json:"initialized"`
	Unlocked        bool `json:"unlocked"`
	LoginCount      int  `json:"loginCount"`
	NoteCount       int  `json:"noteCount"`
	FileCount       int  `json:"fileCount"`
	AutoLockMin     int  `json:"autoLockMin"`
	SecondsToLock   int  `json:"secondsToLock"`
}

// Vault manages an AES-256-GCM encrypted password & file vault on the USB stick.
// The derived key is held solely in RAM while unlocked and zeroed on Lock().
type Vault struct {
	mu           sync.Mutex
	vaultPath    string
	filesDir     string
	salt         []byte
	key          []byte
	data         *vaultData
	lastActivity time.Time
	autoLockDur  time.Duration
}

// NewVault constructs a Vault instance using the given vault file and encrypted files folder.
func NewVault(vaultPath, filesDir string, autoLockMin int) *Vault {
	if autoLockMin <= 0 {
		autoLockMin = 10
	}
	return &Vault{
		vaultPath:   vaultPath,
		filesDir:    filesDir,
		autoLockDur: time.Duration(autoLockMin) * time.Minute,
	}
}

// SetAutoLockMinutes updates the inactivity auto-lock duration.
func (v *Vault) SetAutoLockMinutes(min int) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if min <= 0 {
		min = 10
	}
	v.autoLockDur = time.Duration(min) * time.Minute
}

func (v *Vault) checkAutoLockLocked() {
	if v.key != nil && time.Since(v.lastActivity) > v.autoLockDur {
		v.lockLocked()
	}
}

func (v *Vault) lockLocked() {
	if v.key != nil {
		ZeroBytes(v.key)
		v.key = nil
	}
	v.salt = nil
	v.data = nil
}

// Status returns the current vault status without requiring it to be unlocked.
func (v *Vault) Status() VaultStatus {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.checkAutoLockLocked()
	_, err := os.Stat(v.vaultPath)
	init := err == nil
	st := VaultStatus{
		Initialized: init,
		Unlocked:    v.key != nil && v.data != nil,
		AutoLockMin: int(v.autoLockDur / time.Minute),
	}
	if st.Unlocked {
		st.LoginCount = len(v.data.Logins)
		st.NoteCount = len(v.data.Notes)
		st.FileCount = len(v.data.Files)
		rem := v.autoLockDur - time.Since(v.lastActivity)
		if rem > 0 {
			st.SecondsToLock = int(rem.Seconds())
		}
	}
	return st
}

// Init creates a brand new encrypted vault protected by masterPassword.
func (v *Vault) Init(masterPassword string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if _, err := os.Stat(v.vaultPath); err == nil {
		return errors.New("Tresor ist bereits eingerichtet")
	}
	if len(masterPassword) < 6 {
		return errors.New("Master-Passwort muss mindestens 6 Zeichen lang sein")
	}
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	key, err := DeriveKey(masterPassword, salt)
	if err != nil {
		return err
	}
	v.salt = salt
	v.key = key
	v.data = &vaultData{
		Logins: []LoginItem{},
		Notes:  []SecretNote{},
		Files:  []VaultFileMeta{},
	}
	v.lastActivity = time.Now()
	if err := os.MkdirAll(v.filesDir, 0o700); err != nil {
		v.lockLocked()
		return err
	}
	if err := v.saveLocked(); err != nil {
		v.lockLocked()
		return err
	}
	return nil
}

// Unlock derives the key from masterPassword and decrypts vault.uusb into RAM.
func (v *Vault) Unlock(masterPassword string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	blob, err := os.ReadFile(v.vaultPath)
	if err != nil {
		if os.IsNotExist(err) {
			return errors.New("Tresor ist noch nicht eingerichtet")
		}
		return err
	}
	if len(blob) < headerLen || string(blob[:len(FileMagic)]) != FileMagic {
		return errors.New("Tresor-Datei ist beschädigt")
	}
	salt := append([]byte(nil), blob[len(FileMagic):len(FileMagic)+saltLen]...)
	key, err := DeriveKey(masterPassword, salt)
	if err != nil {
		return err
	}
	pt, err := decryptWithKey(blob, key)
	if err != nil {
		ZeroBytes(key)
		return errors.New("Falsches Master-Passwort")
	}
	var d vaultData
	if err := json.Unmarshal(pt, &d); err != nil {
		ZeroBytes(key)
		return errors.New("Tresor-Inhalt konnte nicht gelesen werden")
	}
	if d.Logins == nil {
		d.Logins = []LoginItem{}
	}
	if d.Notes == nil {
		d.Notes = []SecretNote{}
	}
	if d.Files == nil {
		d.Files = []VaultFileMeta{}
	}
	v.lockLocked()
	v.salt = salt
	v.key = key
	v.data = &d
	v.lastActivity = time.Now()
	return nil
}

// Lock zeroes the in-memory key and clears decrypted vault data.
func (v *Vault) Lock() {
	v.mu.Lock()
	defer v.mu.Unlock()
	v.lockLocked()
}

func (v *Vault) ensureUnlockedLocked() error {
	v.checkAutoLockLocked()
	if v.key == nil || v.data == nil {
		return errors.New("Tresor ist gesperrt")
	}
	v.lastActivity = time.Now()
	return nil
}

func (v *Vault) saveLocked() error {
	raw, err := json.Marshal(v.data)
	if err != nil {
		return err
	}
	enc, err := encryptWithKey(raw, v.key, v.salt)
	if err != nil {
		return err
	}
	return portable.AtomicWriteFile(v.vaultPath, enc, 0o600)
}

func randomID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// ChangePassword re-encrypts the vault and stored vault files with a new master password.
func (v *Vault) ChangePassword(oldPassword, newPassword string) error {
	if len(newPassword) < 6 {
		return errors.New("Neues Master-Passwort muss mindestens 6 Zeichen lang sein")
	}
	if err := v.Unlock(oldPassword); err != nil {
		return err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	newSalt := make([]byte, saltLen)
	if _, err := rand.Read(newSalt); err != nil {
		return err
	}
	newKey, err := DeriveKey(newPassword, newSalt)
	if err != nil {
		return err
	}
	// Re-encrypt every stored file in Vault/
	for _, f := range v.data.Files {
		fp := filepath.Join(v.filesDir, f.ID+".uusbvault")
		blob, err := os.ReadFile(fp)
		if err != nil {
			continue
		}
		pt, err := decryptWithKey(blob, v.key)
		if err != nil {
			ZeroBytes(newKey)
			return fmt.Errorf("Datei %s konnte nicht umgeschlüsselt werden: %w", f.Name, err)
		}
		enc, err := encryptWithKey(pt, newKey, newSalt)
		ZeroBytes(pt)
		if err != nil {
			ZeroBytes(newKey)
			return err
		}
		if err := portable.AtomicWriteFile(fp, enc, 0o600); err != nil {
			ZeroBytes(newKey)
			return err
		}
	}
	ZeroBytes(v.key)
	v.salt = newSalt
	v.key = newKey
	v.lastActivity = time.Now()
	return v.saveLocked()
}

// ListItems returns copies of all vault logins, notes, and file metadata.
func (v *Vault) ListItems() ([]LoginItem, []SecretNote, []VaultFileMeta, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return nil, nil, nil, err
	}
	logins := append([]LoginItem(nil), v.data.Logins...)
	notes := append([]SecretNote(nil), v.data.Notes...)
	files := append([]VaultFileMeta(nil), v.data.Files...)
	return logins, notes, files, nil
}

// UpsertLogin inserts or updates a login entry.
func (v *Vault) UpsertLogin(item LoginItem) (LoginItem, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return LoginItem{}, err
	}
	item.UpdatedAt = time.Now().Format(time.RFC3339)
	if item.ID == "" {
		item.ID = randomID()
		v.data.Logins = append([]LoginItem{item}, v.data.Logins...)
	} else {
		found := false
		for i := range v.data.Logins {
			if v.data.Logins[i].ID == item.ID {
				v.data.Logins[i] = item
				found = true
				break
			}
		}
		if !found {
			v.data.Logins = append([]LoginItem{item}, v.data.Logins...)
		}
	}
	return item, v.saveLocked()
}

// DeleteLogin removes a login entry by ID.
func (v *Vault) DeleteLogin(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return err
	}
	out := make([]LoginItem, 0, len(v.data.Logins))
	for _, it := range v.data.Logins {
		if it.ID != id {
			out = append(out, it)
		}
	}
	v.data.Logins = out
	return v.saveLocked()
}

// UpsertNote inserts or updates a secret note.
func (v *Vault) UpsertNote(note SecretNote) (SecretNote, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return SecretNote{}, err
	}
	note.UpdatedAt = time.Now().Format(time.RFC3339)
	if note.ID == "" {
		note.ID = randomID()
		v.data.Notes = append([]SecretNote{note}, v.data.Notes...)
	} else {
		found := false
		for i := range v.data.Notes {
			if v.data.Notes[i].ID == note.ID {
				v.data.Notes[i] = note
				found = true
				break
			}
		}
		if !found {
			v.data.Notes = append([]SecretNote{note}, v.data.Notes...)
		}
	}
	return note, v.saveLocked()
}

// DeleteNote removes a secret note by ID.
func (v *Vault) DeleteNote(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return err
	}
	out := make([]SecretNote, 0, len(v.data.Notes))
	for _, n := range v.data.Notes {
		if n.ID != id {
			out = append(out, n)
		}
	}
	v.data.Notes = out
	return v.saveLocked()
}

// AddFile encrypts a file using the vault key and stores it under Vault/<id>.uusbvault.
func (v *Vault) AddFile(name string, data []byte) (VaultFileMeta, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return VaultFileMeta{}, err
	}
	if err := os.MkdirAll(v.filesDir, 0o700); err != nil {
		return VaultFileMeta{}, err
	}
	id := randomID()
	enc, err := encryptWithKey(data, v.key, v.salt)
	if err != nil {
		return VaultFileMeta{}, err
	}
	fp := filepath.Join(v.filesDir, id+".uusbvault")
	if err := portable.AtomicWriteFile(fp, enc, 0o600); err != nil {
		return VaultFileMeta{}, err
	}
	meta := VaultFileMeta{
		ID:        id,
		Name:      filepath.Base(name),
		Size:      int64(len(data)),
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	v.data.Files = append([]VaultFileMeta{meta}, v.data.Files...)
	if err := v.saveLocked(); err != nil {
		_ = os.Remove(fp)
		return VaultFileMeta{}, err
	}
	return meta, nil
}

// GetFile decrypts and returns a stored vault file.
func (v *Vault) GetFile(id string) (string, []byte, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return "", nil, err
	}
	var name string
	for _, f := range v.data.Files {
		if f.ID == id {
			name = f.Name
			break
		}
	}
	if name == "" {
		return "", nil, errors.New("Datei nicht gefunden")
	}
	fp := filepath.Join(v.filesDir, id+".uusbvault")
	blob, err := os.ReadFile(fp)
	if err != nil {
		return "", nil, err
	}
	pt, err := decryptWithKey(blob, v.key)
	if err != nil {
		return "", nil, err
	}
	return name, pt, nil
}

// DeleteFile deletes an encrypted vault file and its metadata entry.
func (v *Vault) DeleteFile(id string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.ensureUnlockedLocked(); err != nil {
		return err
	}
	out := make([]VaultFileMeta, 0, len(v.data.Files))
	found := false
	for _, f := range v.data.Files {
		if f.ID == id {
			found = true
			continue
		}
		out = append(out, f)
	}
	if !found {
		return errors.New("Datei nicht gefunden")
	}
	_ = os.Remove(filepath.Join(v.filesDir, id+".uusbvault"))
	v.data.Files = out
	return v.saveLocked()
}
