package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"os"
	"strings"
)

const (
	// FileMagic identifies UsefulUSB encrypted files (UUSBENC1).
	FileMagic = "UUSBENC1"
	saltLen   = 16
	nonceLen  = 12
	keyLen    = 32
	pbkdfIter = 200000
	headerLen = len(FileMagic) + saltLen + nonceLen
)

// DeriveKey derives a 256-bit AES key using PBKDF2-HMAC-SHA256.
func DeriveKey(password string, salt []byte) ([]byte, error) {
	return pbkdf2.Key(sha256.New, password, salt, pbkdfIter, keyLen)
}

// ZeroBytes overwrites sensitive byte slices in memory.
func ZeroBytes(b []byte) {
	for i := range b {
		b[i] = 0
	}
}

// EncryptBytes encrypts plaintext bytes with AES-256-GCM and PBKDF2-SHA256.
func EncryptBytes(plaintext []byte, password string) ([]byte, error) {
	if password == "" {
		return nil, errors.New("Passwort darf nicht leer sein")
	}
	salt := make([]byte, saltLen)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, err
	}
	key, err := DeriveKey(password, salt)
	if err != nil {
		return nil, err
	}
	defer ZeroBytes(key)
	return encryptWithKey(plaintext, key, salt)
}

func encryptWithKey(plaintext, key, salt []byte) ([]byte, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, nonceLen)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	out := make([]byte, 0, headerLen+len(plaintext)+gcm.Overhead())
	out = append(out, []byte(FileMagic)...)
	out = append(out, salt...)
	out = append(out, nonce...)
	out = gcm.Seal(out, nonce, plaintext, []byte(FileMagic))
	return out, nil
}

// DecryptBytes decrypts a UUSBENC1 payload using the given password.
func DecryptBytes(blob []byte, password string) ([]byte, error) {
	if password == "" {
		return nil, errors.New("Passwort darf nicht leer sein")
	}
	if len(blob) < headerLen {
		return nil, errors.New("Datei ist zu klein oder keine gültige UsefulUSB-Verschlüsselung")
	}
	if string(blob[:len(FileMagic)]) != FileMagic {
		return nil, errors.New("Ungültiges Dateiformat (UUSBENC1-Header fehlt)")
	}
	salt := blob[len(FileMagic) : len(FileMagic)+saltLen]
	key, err := DeriveKey(password, salt)
	if err != nil {
		return nil, err
	}
	defer ZeroBytes(key)
	return decryptWithKey(blob, key)
}

func decryptWithKey(blob, key []byte) ([]byte, error) {
	if len(blob) < headerLen {
		return nil, errors.New("Ungültiges verschlüsseltes Format")
	}
	if string(blob[:len(FileMagic)]) != FileMagic {
		return nil, errors.New("Ungültiger Header")
	}
	nonce := blob[len(FileMagic)+saltLen : headerLen]
	ct := blob[headerLen:]
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	pt, err := gcm.Open(nil, nonce, ct, []byte(FileMagic))
	if err != nil {
		return nil, errors.New("Entschlüsselung fehlgeschlagen: falsches Passwort oder beschädigte Datei")
	}
	return pt, nil
}

// EncryptFile encrypts srcPath to dstPath (defaults to srcPath+".uusbenc").
func EncryptFile(srcPath, dstPath, password string) (string, error) {
	if dstPath == "" {
		dstPath = srcPath + ".uusbenc"
	}
	data, err := os.ReadFile(srcPath)
	if err != nil {
		return "", fmt.Errorf("Quelldatei konnte nicht gelesen werden: %w", err)
	}
	if len(data) > 256*1024*1024 {
		return "", errors.New("Datei ist größer als 256 MB (Limit für In-Memory-Verschlüsselung)")
	}
	enc, err := EncryptBytes(data, password)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(dstPath, enc, 0o600); err != nil {
		return "", fmt.Errorf("Zieldatei konnte nicht geschrieben werden: %w", err)
	}
	return dstPath, nil
}

// DecryptFile decrypts srcPath to dstPath (strips ".uusbenc" when empty).
func DecryptFile(srcPath, dstPath, password string) (string, error) {
	if dstPath == "" {
		if strings.HasSuffix(strings.ToLower(srcPath), ".uusbenc") {
			dstPath = srcPath[:len(srcPath)-len(".uusbenc")]
		} else {
			dstPath = srcPath + ".decrypted"
		}
	}
	data, err := os.ReadFile(srcPath)
	if err != nil {
		return "", fmt.Errorf("Datei konnte nicht gelesen werden: %w", err)
	}
	dec, err := DecryptBytes(data, password)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(dstPath, dec, 0o600); err != nil {
		return "", fmt.Errorf("Entschlüsselte Datei konnte nicht gespeichert werden: %w", err)
	}
	return dstPath, nil
}

// PasswordOptions configures random password generation.
type PasswordOptions struct {
	Length    int  `json:"length"`
	Lowercase bool `json:"lowercase"`
	Uppercase bool `json:"uppercase"`
	Digits    bool `json:"digits"`
	Symbols   bool `json:"symbols"`
	NoSimilar bool `json:"noSimilar"`
}

// PasswordResult holds a generated password and strength analysis.
type PasswordResult struct {
	Password string  `json:"password"`
	Entropy  float64 `json:"entropy"`
	Score    int     `json:"score"` // 0..4
	Label    string  `json:"label"`
}

const (
	charsLower = "abcdefghijklmnopqrstuvwxyz"
	charsUpper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
	charsDigit = "0123456789"
	charsSym   = "!@#$%^&*()-_=+[]{};:,.?/"
	similarSet = "il1Lo0O"
)

func filterSimilar(s string) string {
	var b strings.Builder
	for _, r := range s {
		if !strings.ContainsRune(similarSet, r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func randInt(max int) (int, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(int64(max)))
	if err != nil {
		return 0, err
	}
	return int(n.Int64()), nil
}

// GeneratePassword creates a cryptographically secure random password.
func GeneratePassword(opts PasswordOptions) (PasswordResult, error) {
	if opts.Length < 4 {
		opts.Length = 4
	}
	if opts.Length > 128 {
		opts.Length = 128
	}
	var pools []string
	if opts.Lowercase {
		pools = append(pools, charsLower)
	}
	if opts.Uppercase {
		pools = append(pools, charsUpper)
	}
	if opts.Digits {
		pools = append(pools, charsDigit)
	}
	if opts.Symbols {
		pools = append(pools, charsSym)
	}
	if len(pools) == 0 {
		pools = []string{charsLower, charsUpper, charsDigit}
	}
	if opts.NoSimilar {
		for i := range pools {
			f := filterSimilar(pools[i])
			if f != "" {
				pools[i] = f
			}
		}
	}
	all := strings.Join(pools, "")
	out := make([]byte, opts.Length)
	// Ensure at least one character from each enabled pool
	for i := 0; i < len(pools) && i < opts.Length; i++ {
		idx, err := randInt(len(pools[i]))
		if err != nil {
			return PasswordResult{}, err
		}
		out[i] = pools[i][idx]
	}
	for i := len(pools); i < opts.Length; i++ {
		idx, err := randInt(len(all))
		if err != nil {
			return PasswordResult{}, err
		}
		out[i] = all[idx]
	}
	// Fisher-Yates shuffle
	for i := len(out) - 1; i > 0; i-- {
		j, err := randInt(i + 1)
		if err != nil {
			return PasswordResult{}, err
		}
		out[i], out[j] = out[j], out[i]
	}
	pw := string(out)
	return AnalyzePassword(pw), nil
}

// German-friendly memorable word list for passphrases.
var germanWords = []string{
	"Alpen", "Anker", "Apfel", "Atelier", "Bahnhof", "Balkon", "Becher", "Birke",
	"Blatt", "Blume", "Bogen", "Brise", "Brücke", "Büro", "Dachs", "Dampf",
	"Donner", "Drache", "Echo", "Eiche", "Eisberg", "Erde", "Falke", "Falter",
	"Farbe", "Fels", "Fenster", "Feuer", "Fichte", "Fjord", "Flocke", "Fluss",
	"Fuchs", "Funke", "Garten", "Gipfel", "Glanz", "Globus", "Granit", "Gras",
	"Hafen", "Hammer", "Harfe", "Heimat", "Herbst", "Himmel", "Hobel", "Horizont",
	"Insel", "Juwel", "Kabel", "Kaffee", "Kaktus", "Kanu", "Kegel", "Kerze",
	"Kiesel", "Klang", "Kompass", "Koralle", "Kranich", "Kristall", "Küste", "Lampe",
	"Laterne", "Leuchtturm", "Libelle", "Licht", "Linde", "Löwe", "Magnet", "Mandel",
	"Marmor", "Mauer", "Meise", "Melodie", "Meteor", "Mond", "Moos", "Muschel",
	"Nebel", "Nuss", "Oase", "Ozean", "Palme", "Papier", "Pause", "Perle",
	"Pfad", "Pfeil", "Pinie", "Planet", "Platine", "Puder", "Quelle", "Rakete",
	"Rabe", "Regen", "Reise", "Riff", "Ring", "Ritter", "Robbe", "Rose",
	"Rubin", "Sand", "Saphir", "Schatten", "Schiff", "Schloss", "Schnee", "Schwalbe",
	"Segel", "Seide", "Silber", "Smaragd", "Sommer", "Sonne", "Spiegel", "Stern",
	"Stift", "Sturm", "Tanne", "Taube", "Teich", "Tempo", "Tiger", "Tinte",
	"Trommel", "Tulpe", "Turm", "Ufer", "Vulkan", "Wachtel", "Wald", "Welle",
	"Wiese", "Wind", "Winter", "Woge", "Wolke", "Wunder", "Zebra", "Zeder",
}

// GeneratePassphrase generates a memorable German passphrase with optional number suffix.
func GeneratePassphrase(words int, sep string, addNumber bool) (PasswordResult, error) {
	if words < 3 {
		words = 3
	}
	if words > 10 {
		words = 10
	}
	if sep == "" {
		sep = "-"
	}
	chosen := make([]string, words)
	for i := 0; i < words; i++ {
		idx, err := randInt(len(germanWords))
		if err != nil {
			return PasswordResult{}, err
		}
		chosen[i] = germanWords[idx]
	}
	if addNumber {
		n, err := randInt(900)
		if err != nil {
			return PasswordResult{}, err
		}
		chosen = append(chosen, fmt.Sprintf("%d", n+100))
	}
	pw := strings.Join(chosen, sep)
	entropy := float64(words) * math.Log2(float64(len(germanWords)))
	if addNumber {
		entropy += math.Log2(900)
	}
	entropy = math.Round(entropy*10) / 10
	score, label := entropyToScore(entropy)
	return PasswordResult{Password: pw, Entropy: entropy, Score: score, Label: label}, nil
}

// AnalyzePassword computes approximate entropy and a German strength label.
func AnalyzePassword(pw string) PasswordResult {
	if pw == "" {
		return PasswordResult{Score: 0, Label: "Leer"}
	}
	var hasL, hasU, hasD, hasS bool
	for _, r := range pw {
		switch {
		case r >= 'a' && r <= 'z':
			hasL = true
		case r >= 'A' && r <= 'Z':
			hasU = true
		case r >= '0' && r <= '9':
			hasD = true
		default:
			hasS = true
		}
	}
	charset := 0
	if hasL {
		charset += 26
	}
	if hasU {
		charset += 26
	}
	if hasD {
		charset += 10
	}
	if hasS {
		charset += 33
	}
	if charset == 0 {
		charset = 26
	}
	entropy := float64(len([]rune(pw))) * math.Log2(float64(charset))
	entropy = math.Round(entropy*10) / 10
	score, label := entropyToScore(entropy)
	return PasswordResult{
		Password: pw,
		Entropy:  entropy,
		Score:    score,
		Label:    label,
	}
}

func entropyToScore(entropy float64) (int, string) {
	switch {
	case entropy < 35:
		return 0, "Sehr schwach"
	case entropy < 50:
		return 1, "Schwach"
	case entropy < 68:
		return 2, "Mittel"
	case entropy < 90:
		return 3, "Stark"
	default:
		return 4, "Sehr stark"
	}
}
