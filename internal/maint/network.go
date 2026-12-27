package maint

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os/exec"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DNSResult contains resolved records for a hostname.
type DNSResult struct {
	Host  string   `json:"host"`
	IPs   []string `json:"ips"`
	MX    []string `json:"mx"`
	TXT   []string `json:"txt"`
	CNAME string   `json:"cname"`
}

// PortResult describes a single TCP port probe.
type PortResult struct {
	Port   int    `json:"port"`
	Open   bool   `json:"open"`
	Label  string `json:"label"`
	TimeMs int64  `json:"timeMs"`
}

var commonPortLabels = map[int]string{
	21:    "FTP",
	22:    "SSH",
	23:    "Telnet",
	25:    "SMTP",
	53:    "DNS",
	80:    "HTTP",
	110:   "POP3",
	135:   "RPC",
	139:   "NetBIOS",
	143:   "IMAP",
	443:   "HTTPS",
	445:   "SMB",
	587:   "SMTP/TLS",
	993:   "IMAPS",
	1433:  "MSSQL",
	3306:  "MySQL",
	3389:  "RDP",
	5432:  "PostgreSQL",
	5900:  "VNC",
	8080:  "HTTP-Alt",
	8443:  "HTTPS-Alt",
}

// LookupDNS performs A/AAAA, MX, TXT and CNAME lookups for host.
func LookupDNS(host string) (DNSResult, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return DNSResult{}, errors.New("Hostname darf nicht leer sein")
	}
	res := DNSResult{Host: host, IPs: []string{}, MX: []string{}, TXT: []string{}}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	r := net.Resolver{}
	if ips, err := r.LookupIPAddr(ctx, host); err == nil {
		for _, ip := range ips {
			res.IPs = append(res.IPs, ip.String())
		}
	}
	if mxs, err := r.LookupMX(ctx, host); err == nil {
		for _, mx := range mxs {
			res.MX = append(res.MX, fmt.Sprintf("%s (Prio %d)", strings.TrimSuffix(mx.Host, "."), mx.Pref))
		}
	}
	if txts, err := r.LookupTXT(ctx, host); err == nil {
		res.TXT = txts
	}
	if cname, err := r.LookupCNAME(ctx, host); err == nil {
		c := strings.TrimSuffix(cname, ".")
		if c != strings.TrimSuffix(host, ".") {
			res.CNAME = c
		}
	}
	return res, nil
}

// ScanPorts checks up to 100 TCP ports on host with bounded concurrency.
func ScanPorts(host string, ports []int, timeoutMs int) ([]PortResult, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return nil, errors.New("Host/IP darf nicht leer sein")
	}
	if len(ports) == 0 {
		ports = []int{21, 22, 53, 80, 135, 139, 443, 445, 3306, 3389, 5432, 8080, 8443}
	}
	if len(ports) > 100 {
		ports = ports[:100]
	}
	if timeoutMs <= 0 {
		timeoutMs = 500
	}
	if timeoutMs > 2000 {
		timeoutMs = 2000
	}
	timeout := time.Duration(timeoutMs) * time.Millisecond

	results := make([]PortResult, len(ports))
	sem := make(chan struct{}, 20)
	var wg sync.WaitGroup
	for i, p := range ports {
		if p < 1 || p > 65535 {
			continue
		}
		wg.Add(1)
		go func(idx, port int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			start := time.Now()
			addr := net.JoinHostPort(host, strconv.Itoa(port))
			conn, err := net.DialTimeout("tcp", addr, timeout)
			elapsed := time.Since(start).Milliseconds()
			open := err == nil
			if open {
				_ = conn.Close()
			}
			results[idx] = PortResult{
				Port:   port,
				Open:   open,
				Label:  commonPortLabels[port],
				TimeMs: elapsed,
			}
		}(i, p)
	}
	wg.Wait()
	sort.Slice(results, func(i, j int) bool { return results[i].Port < results[j].Port })
	return results, nil
}

// ParsePortList parses strings like "22,80,443,8000-8010".
func ParsePortList(spec string) []int {
	seen := map[int]bool{}
	var out []int
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if strings.Contains(part, "-") {
			rng := strings.SplitN(part, "-", 2)
			a, errA := strconv.Atoi(strings.TrimSpace(rng[0]))
			b, errB := strconv.Atoi(strings.TrimSpace(rng[1]))
			if errA != nil || errB != nil || a > b {
				continue
			}
			for p := a; p <= b && len(out) < 100; p++ {
				if p >= 1 && p <= 65535 && !seen[p] {
					seen[p] = true
					out = append(out, p)
				}
			}
		} else {
			p, err := strconv.Atoi(part)
			if err == nil && p >= 1 && p <= 65535 && !seen[p] && len(out) < 100 {
				seen[p] = true
				out = append(out, p)
			}
		}
	}
	return out
}

// PingHost runs a bounded system ping and returns output text.
func PingHost(host string, count int) (string, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return "", errors.New("Host/IP darf nicht leer sein")
	}
	if strings.HasPrefix(host, "-") {
		return "", errors.New("Ungültiger Hostname")
	}
	if count < 1 || count > 6 {
		count = 4
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		cmd = exec.CommandContext(ctx, "ping", "-n", strconv.Itoa(count), "-w", "1500", host)
	} else {
		cmd = exec.CommandContext(ctx, "ping", "-c", strconv.Itoa(count), "-W", "2", host)
	}
	hideCmdWindow(cmd)
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}
