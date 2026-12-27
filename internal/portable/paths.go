package portable

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"

	"github.com/Finnidk132/UsefulUSB/internal/version"
)

// Paths holds all portable directories and files relative to the executable.
type Paths struct {
	RootDir          string
	ExePath          string
	DataDir          string
	AppsDir          string
	VaultDir         string
	ConfigPath       string
	NotesPath        string
	CatalogCachePath string
	VaultPath        string
	DisabledAutoPath string
}

// ResolvePaths determines all portable paths strictly relative to os.Executable(),
// honoring USEFULUSB_ROOT if set (for dev/tests).
func ResolvePaths() (*Paths, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		// fall back to original path if EvalSymlinks fails
		exe, _ = os.Executable()
	}
	root := filepath.Dir(exe)
	if override := os.Getenv("USEFULUSB_ROOT"); override != "" {
		abs, absErr := filepath.Abs(override)
		if absErr == nil {
			root = abs
		}
	}
	p := &Paths{
		RootDir:          root,
		ExePath:          exe,
		DataDir:          filepath.Join(root, "UsefulUSB_Data"),
		AppsDir:          filepath.Join(root, "PortableApps"),
		VaultDir:         filepath.Join(root, "Vault"),
		ConfigPath:       filepath.Join(root, "UsefulUSB_Data", "config.json"),
		NotesPath:        filepath.Join(root, "UsefulUSB_Data", "notes.json"),
		CatalogCachePath: filepath.Join(root, "UsefulUSB_Data", "catalog_cache.json"),
		VaultPath:        filepath.Join(root, "UsefulUSB_Data", "vault.uusb"),
		DisabledAutoPath: filepath.Join(root, "UsefulUSB_Data", "disabled_autostart.json"),
	}
	return p, nil
}

// ResolvePathsAt builds a Paths struct rooted at an explicit directory.
func ResolvePathsAt(root string) *Paths {
	return &Paths{
		RootDir:          root,
		ExePath:          filepath.Join(root, "UsefulUSB.exe"),
		DataDir:          filepath.Join(root, "UsefulUSB_Data"),
		AppsDir:          filepath.Join(root, "PortableApps"),
		VaultDir:         filepath.Join(root, "Vault"),
		ConfigPath:       filepath.Join(root, "UsefulUSB_Data", "config.json"),
		NotesPath:        filepath.Join(root, "UsefulUSB_Data", "notes.json"),
		CatalogCachePath: filepath.Join(root, "UsefulUSB_Data", "catalog_cache.json"),
		VaultPath:        filepath.Join(root, "UsefulUSB_Data", "vault.uusb"),
		DisabledAutoPath: filepath.Join(root, "UsefulUSB_Data", "disabled_autostart.json"),
	}
}

// EnsureDirs creates the portable directories if they do not exist.
func (p *Paths) EnsureDirs() error {
	for _, d := range []string{p.DataDir, p.AppsDir, p.VaultDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return err
		}
	}
	return nil
}

// CustomApp represents a user-added portable executable on the USB stick.
type CustomApp struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Category    string `json:"category"`
	Description string `json:"description"`
	ExePath     string `json:"exePath"` // relative to RootDir when possible
	Args        string `json:"args,omitempty"`
}

// PomodoroStats persists focus timer progress on the USB stick.
type PomodoroStats struct {
	Date            string `json:"date"`
	CompletedToday  int    `json:"completedToday"`
	TotalCompleted  int    `json:"totalCompleted"`
	FocusMinutes    int    `json:"focusMinutes"`
	ShortBreakMin   int    `json:"shortBreakMin"`
	LongBreakMin    int    `json:"longBreakMin"`
}

// GameHighscores stores local highscores for the offline mini-games.
type GameHighscores struct {
	Snake            int `json:"snake"`
	Game2048         int `json:"game2048"`
	MinesweeperEasy  int `json:"minesweeperEasy"` // best time in seconds (0 = none)
	MinesweeperMed   int `json:"minesweeperMed"`
	MinesweeperHard  int `json:"minesweeperHard"`
}

// Config is the portable JSON configuration stored in UsefulUSB_Data/config.json.
type Config struct {
	Theme             string         `json:"theme"`
	Favorites         []string       `json:"favorites"`
	AutoUpdateCheck   bool           `json:"autoUpdateCheck"`
	AutoUpdateInstall bool           `json:"autoUpdateInstall"`
	UpdateRepo        string         `json:"updateRepo"`
	CustomUpdateURL   string         `json:"customUpdateURL"`
	VaultAutoLockMin  int            `json:"vaultAutoLockMin"`
	PomodoroStats     PomodoroStats  `json:"pomodoroStats"`
	GameHighscores    GameHighscores `json:"gameHighscores"`
	ColorSwatches     []string       `json:"colorSwatches"`
	CustomApps        []CustomApp    `json:"customApps"`
	StickName         string         `json:"stickName,omitempty"`
}

// DefaultConfig returns sensible defaults for UsefulUSB.
func DefaultConfig() Config {
	return Config{
		Theme:             "dark",
		Favorites:         []string{"password", "qr", "sysinfo", "vault", "apps"},
		AutoUpdateCheck:   true,
		AutoUpdateInstall: false,
		UpdateRepo:        version.Repo,
		CustomUpdateURL:   "",
		VaultAutoLockMin:  10,
		PomodoroStats: PomodoroStats{
			FocusMinutes:  25,
			ShortBreakMin: 5,
			LongBreakMin:  15,
		},
		GameHighscores: GameHighscores{},
		ColorSwatches:  []string{"#6366f1", "#06b6d4", "#10b981", "#f59e0b", "#ef4444"},
		CustomApps:     []CustomApp{},
	}
}

// AtomicWriteFile writes data to a temporary file in the same directory and renames it atomically.
func AtomicWriteFile(path string, data []byte, perm os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, perm); err != nil {
		return err
	}
	// On Windows, Rename replaces destination cleanly on Go 1.24; remove fallback just in case.
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(path)
		if err2 := os.Rename(tmp, path); err2 != nil {
			_ = os.Remove(tmp)
			return err
		}
	}
	return nil
}

// ConfigStore manages concurrent read/write access to config.json.
type ConfigStore struct {
	mu   sync.RWMutex
	path string
	cfg  Config
}

// NewConfigStore loads config.json or initializes defaults if missing.
func NewConfigStore(path string) (*ConfigStore, error) {
	cs := &ConfigStore{
		path: path,
		cfg:  DefaultConfig(),
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			_ = cs.saveLocked()
			return cs, nil
		}
		return nil, err
	}
	if err := json.Unmarshal(data, &cs.cfg); err != nil {
		// Corrupted config -> keep backup and reset to defaults
		_ = os.WriteFile(path+".bak", data, 0o600)
		cs.cfg = DefaultConfig()
	}
	cs.applyDefaultsLocked()
	return cs, nil
}

func (cs *ConfigStore) applyDefaultsLocked() {
	if cs.cfg.Theme != "light" && cs.cfg.Theme != "dark" {
		cs.cfg.Theme = "dark"
	}
	if cs.cfg.UpdateRepo == "" {
		cs.cfg.UpdateRepo = version.Repo
	}
	if cs.cfg.VaultAutoLockMin <= 0 {
		cs.cfg.VaultAutoLockMin = 10
	}
	if cs.cfg.PomodoroStats.FocusMinutes <= 0 {
		cs.cfg.PomodoroStats.FocusMinutes = 25
	}
	if cs.cfg.PomodoroStats.ShortBreakMin <= 0 {
		cs.cfg.PomodoroStats.ShortBreakMin = 5
	}
	if cs.cfg.PomodoroStats.LongBreakMin <= 0 {
		cs.cfg.PomodoroStats.LongBreakMin = 15
	}
	if cs.cfg.Favorites == nil {
		cs.cfg.Favorites = []string{}
	}
	if cs.cfg.ColorSwatches == nil {
		cs.cfg.ColorSwatches = []string{}
	}
	if cs.cfg.CustomApps == nil {
		cs.cfg.CustomApps = []CustomApp{}
	}
}

func (cs *ConfigStore) saveLocked() error {
	data, err := json.MarshalIndent(cs.cfg, "", "  ")
	if err != nil {
		return err
	}
	return AtomicWriteFile(cs.path, data, 0o600)
}

// Get returns a copy of the current configuration.
func (cs *ConfigStore) Get() Config {
	cs.mu.RLock()
	defer cs.mu.RUnlock()
	c := cs.cfg
	c.Favorites = append([]string(nil), cs.cfg.Favorites...)
	c.ColorSwatches = append([]string(nil), cs.cfg.ColorSwatches...)
	c.CustomApps = append([]CustomApp(nil), cs.cfg.CustomApps...)
	return c
}

// Update mutates the configuration safely and persists it atomically.
func (cs *ConfigStore) Update(fn func(c *Config)) (Config, error) {
	cs.mu.Lock()
	defer cs.mu.Unlock()
	fn(&cs.cfg)
	cs.applyDefaultsLocked()
	if err := cs.saveLocked(); err != nil {
		return Config{}, err
	}
	c := cs.cfg
	c.Favorites = append([]string(nil), cs.cfg.Favorites...)
	c.ColorSwatches = append([]string(nil), cs.cfg.ColorSwatches...)
	c.CustomApps = append([]CustomApp(nil), cs.cfg.CustomApps...)
	return c, nil
}
