package portable

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"sync"
	"time"
)

// Note represents a portable note saved on the USB stick.
type Note struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Content   string `json:"content"`
	UpdatedAt string `json:"updatedAt"`
}

// NotesStore manages UsefulUSB_Data/notes.json.
type NotesStore struct {
	mu    sync.RWMutex
	path  string
	notes []Note
}

// NewNotesStore loads notes.json or starts with a helpful welcome note.
func NewNotesStore(path string) *NotesStore {
	ns := &NotesStore{path: path}
	b, err := os.ReadFile(path)
	if err == nil && json.Unmarshal(b, &ns.notes) == nil {
		if ns.notes == nil {
			ns.notes = []Note{}
		}
		return ns
	}
	ns.notes = []Note{
		{
			ID:        "welcome",
			Title:     "Willkommen bei UsefulUSB",
			Content:   "Alle deine Notizen werden direkt auf diesem USB-Stick gespeichert — 100 % portabel und ohne Spuren auf dem PC.\n\n- [x] UsefulUSB eingerichtet\n- [ ] Wunsch-Tools im Portable-App-Manager laden\n- [ ] Passwort-Tresor mit Master-Passwort schützen",
			UpdatedAt: time.Now().Format(time.RFC3339),
		},
	}
	_ = ns.saveLocked()
	return ns
}

func (ns *NotesStore) saveLocked() error {
	b, err := json.MarshalIndent(ns.notes, "", "  ")
	if err != nil {
		return err
	}
	return AtomicWriteFile(ns.path, b, 0o600)
}

func (ns *NotesStore) List() []Note {
	ns.mu.RLock()
	defer ns.mu.RUnlock()
	return append([]Note(nil), ns.notes...)
}

func (ns *NotesStore) Upsert(n Note) (Note, error) {
	ns.mu.Lock()
	defer ns.mu.Unlock()
	n.UpdatedAt = time.Now().Format(time.RFC3339)
	if n.ID == "" {
		b := make([]byte, 6)
		_, _ = rand.Read(b)
		n.ID = hex.EncodeToString(b)
		ns.notes = append([]Note{n}, ns.notes...)
	} else {
		found := false
		for i := range ns.notes {
			if ns.notes[i].ID == n.ID {
				ns.notes[i] = n
				found = true
				break
			}
		}
		if !found {
			ns.notes = append([]Note{n}, ns.notes...)
		}
	}
	return n, ns.saveLocked()
}

func (ns *NotesStore) Delete(id string) error {
	ns.mu.Lock()
	defer ns.mu.Unlock()
	out := make([]Note, 0, len(ns.notes))
	for _, n := range ns.notes {
		if n.ID != id {
			out = append(out, n)
		}
	}
	ns.notes = out
	return ns.saveLocked()
}
