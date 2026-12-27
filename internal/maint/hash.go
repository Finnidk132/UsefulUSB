package maint

import (
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/subtle"
	"encoding/hex"
	"io"
	"os"
	"strings"
)

// HashResult holds computed digests for text or a file.
type HashResult struct {
	Target  string `json:"target"`
	Size    int64  `json:"size"`
	MD5     string `json:"md5"`
	SHA1    string `json:"sha1"`
	SHA256  string `json:"sha256"`
	SHA512  string `json:"sha512"`
	Matched string `json:"matched,omitempty"` // algorithm matched when compare != ""
	Matches bool   `json:"matches"`
}

// HashBytes computes MD5, SHA-1, SHA-256, and SHA-512 of a byte slice.
func HashBytes(data []byte, target, compare string) HashResult {
	m := md5.Sum(data)
	s1 := sha1.Sum(data)
	s256 := sha256.Sum256(data)
	s512 := sha512.Sum512(data)
	res := HashResult{
		Target: target,
		Size:   int64(len(data)),
		MD5:    hex.EncodeToString(m[:]),
		SHA1:   hex.EncodeToString(s1[:]),
		SHA256: hex.EncodeToString(s256[:]),
		SHA512: hex.EncodeToString(s512[:]),
	}
	applyCompare(&res, compare)
	return res
}

// HashFile streams a file through MD5, SHA-1, SHA-256, and SHA-512.
func HashFile(path, compare string) (HashResult, error) {
	f, err := os.Open(path)
	if err != nil {
		return HashResult{}, err
	}
	defer f.Close()
	hM := md5.New()
	h1 := sha1.New()
	h256 := sha256.New()
	h512 := sha512.New()
	mw := io.MultiWriter(hM, h1, h256, h512)
	n, err := io.Copy(mw, f)
	if err != nil {
		return HashResult{}, err
	}
	res := HashResult{
		Target: path,
		Size:   n,
		MD5:    hex.EncodeToString(hM.Sum(nil)),
		SHA1:   hex.EncodeToString(h1.Sum(nil)),
		SHA256: hex.EncodeToString(h256.Sum(nil)),
		SHA512: hex.EncodeToString(h512.Sum(nil)),
	}
	applyCompare(&res, compare)
	return res, nil
}

func applyCompare(res *HashResult, compare string) {
	c := strings.ToLower(strings.TrimSpace(compare))
	if c == "" {
		return
	}
	pairs := []struct {
		name string
		val  string
	}{
		{"MD5", res.MD5},
		{"SHA-1", res.SHA1},
		{"SHA-256", res.SHA256},
		{"SHA-512", res.SHA512},
	}
	for _, p := range pairs {
		if len(c) == len(p.val) && subtle.ConstantTimeCompare([]byte(c), []byte(p.val)) == 1 {
			res.Matches = true
			res.Matched = p.name
			return
		}
	}
}
