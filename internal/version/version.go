package version

import (
	"strconv"
	"strings"
)

// Version, Repo and BuildDate can be overridden via -ldflags at build time.
var (
	Version   = "1.2.4"
	Repo      = "Finnidk132/UsefulUSB"
	BuildDate = "dev"
)

// ParseSemver parses a semver string (with optional leading "v" and suffix) into [major, minor, patch].
func ParseSemver(s string) ([3]int, bool) {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	if idx := strings.IndexAny(s, "-+"); idx != -1 {
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	if len(parts) < 1 || len(parts) > 3 {
		return [3]int{}, false
	}
	var out [3]int
	for i := 0; i < len(parts); i++ {
		if parts[i] == "" {
			return [3]int{}, false
		}
		n, err := strconv.Atoi(parts[i])
		if err != nil || n < 0 {
			return [3]int{}, false
		}
		out[i] = n
	}
	return out, true
}

// CompareSemver compares two semver strings.
// Returns -1 if a < b, 0 if a == b, and 1 if a > b.
func CompareSemver(a, b string) int {
	pa, oka := ParseSemver(a)
	pb, okb := ParseSemver(b)
	if !oka && !okb {
		return strings.Compare(strings.TrimSpace(a), strings.TrimSpace(b))
	}
	if !oka {
		return -1
	}
	if !okb {
		return 1
	}
	for i := 0; i < 3; i++ {
		if pa[i] < pb[i] {
			return -1
		}
		if pa[i] > pb[i] {
			return 1
		}
	}
	return 0
}
