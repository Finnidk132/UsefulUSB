package qrcode

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"strconv"
	"strings"
)

// ECCLevel represents QR error correction level.
type ECCLevel int

const (
	ECCL ECCLevel = 0 // ~7%
	ECCM ECCLevel = 1 // ~15%
	ECCQ ECCLevel = 2 // ~25%
	ECCH ECCLevel = 3 // ~30%
)

// ParseECC parses "L", "M", "Q", "H" (default M).
func ParseECC(s string) ECCLevel {
	switch strings.ToUpper(strings.TrimSpace(s)) {
	case "L":
		return ECCL
	case "Q":
		return ECCQ
	case "H":
		return ECCH
	default:
		return ECCM
	}
}

// WiFiPayload formats a standard WiFi QR payload string with proper escaping.
func WiFiPayload(ssid, password, auth string, hidden bool) string {
	esc := func(s string) string {
		r := strings.NewReplacer(`\`, `\\`, `;`, `\;`, `,`, `\,`, `:`, `\:`, `"`, `\"`)
		return r.Replace(s)
	}
	if auth == "" {
		auth = "WPA"
	}
	auth = strings.ToUpper(auth)
	h := "false"
	if hidden {
		h = "true"
	}
	if auth == "NOPASS" {
		return fmt.Sprintf("WIFI:T:nopass;S:%s;H:%s;;", esc(ssid), h)
	}
	return fmt.Sprintf("WIFI:T:%s;S:%s;P:%s;H:%s;;", auth, esc(ssid), esc(password), h)
}

// QRCode holds the generated QR matrix.
type QRCode struct {
	Version int
	Size    int
	Modules [][]bool
}

type versionSpec struct {
	totalCodewords int
	eccPerBlock    [4]int
	numBlocks      [4]int
	alignment      []int
}

// Versions 1..10 per ISO/IEC 18004.
// ECC order: L=0, M=1, Q=2, H=3.
var specs = [11]versionSpec{
	{},
	{26, [4]int{7, 10, 13, 17}, [4]int{1, 1, 1, 1}, nil},
	{44, [4]int{10, 16, 22, 28}, [4]int{1, 1, 1, 1}, []int{6, 18}},
	{70, [4]int{15, 26, 18, 22}, [4]int{1, 1, 2, 2}, []int{6, 22}},
	{100, [4]int{20, 18, 26, 16}, [4]int{1, 2, 2, 4}, []int{6, 26}},
	{134, [4]int{26, 24, 18, 22}, [4]int{1, 2, 4, 4}, []int{6, 30}},
	{172, [4]int{18, 16, 24, 28}, [4]int{2, 4, 4, 4}, []int{6, 34}},
	{196, [4]int{20, 18, 18, 26}, [4]int{2, 4, 6, 5}, []int{6, 22, 38}},
	{242, [4]int{24, 22, 22, 26}, [4]int{2, 4, 6, 6}, []int{6, 24, 42}},
	{292, [4]int{30, 22, 20, 24}, [4]int{2, 5, 8, 8}, []int{6, 26, 46}},
	{346, [4]int{18, 26, 24, 28}, [4]int{4, 5, 8, 8}, []int{6, 28, 50}},
}

// formatBits table indexed by [ecc][mask] (ISO/IEC 18004 Annex C).
var formatECCBits = [4]int{1, 0, 3, 2} // L=01, M=00, Q=11, H=10

// Encode creates a QRCode in Byte mode (UTF-8) for versions 1..10.
func Encode(content string, ecc ECCLevel) (*QRCode, error) {
	data := []byte(content)
	ver := 0
	for v := 1; v <= 10; v++ {
		sp := specs[v]
		dataCap := sp.totalCodewords - sp.eccPerBlock[ecc]*sp.numBlocks[ecc]
		// Byte mode overhead: 4 mode bits + (8 for v1..9, 16 for v10+) len bits + 4 term bits
		lenBits := 8
		if v >= 10 {
			lenBits = 16
		}
		if 4+lenBits+len(data)*8 <= dataCap*8 {
			ver = v
			break
		}
	}
	if ver == 0 {
		return nil, errors.New("Text ist zu lang für einen QR-Code (max. ca. 270 Bytes bei Level L)")
	}

	sp := specs[ver]
	totalECC := sp.eccPerBlock[ecc] * sp.numBlocks[ecc]
	dataCap := sp.totalCodewords - totalECC

	// Build bit stream
	bits := &bitBuf{}
	bits.append(0b0100, 4) // Byte mode
	lenBits := 8
	if ver >= 10 {
		lenBits = 16
	}
	bits.append(len(data), lenBits)
	for _, b := range data {
		bits.append(int(b), 8)
	}
	// Terminator (up to 4 zero bits)
	rem := dataCap*8 - len(bits.b)
	if rem > 4 {
		rem = 4
	}
	bits.append(0, rem)
	// Byte alignment
	if mod := len(bits.b) % 8; mod != 0 {
		bits.append(0, 8-mod)
	}
	// Pad bytes 0xEC, 0x11 alternating
	pad := []int{0xEC, 0x11}
	for i := 0; len(bits.b) < dataCap*8; i++ {
		bits.append(pad[i%2], 8)
	}
	dataBytes := bits.bytes()

	// Split into blocks (ISO/IEC 18004: short blocks first, then long blocks)
	numBlocks := sp.numBlocks[ecc]
	eccLen := sp.eccPerBlock[ecc]
	shortLen := dataCap / numBlocks
	numLong := dataCap % numBlocks
	numShort := numBlocks - numLong

	dataBlocks := make([][]byte, numBlocks)
	eccBlocks := make([][]byte, numBlocks)
	off := 0
	for i := 0; i < numBlocks; i++ {
		blen := shortLen
		if i >= numShort {
			blen++
		}
		blk := make([]byte, blen)
		copy(blk, dataBytes[off:off+blen])
		off += blen
		dataBlocks[i] = blk
		eccBlocks[i] = rsEncode(blk, eccLen)
	}

	// Interleave data codewords, then ECC codewords
	var finalBytes []byte
	maxDataLen := shortLen
	if numLong > 0 {
		maxDataLen++
	}
	for col := 0; col < maxDataLen; col++ {
		for b := 0; b < numBlocks; b++ {
			if col < len(dataBlocks[b]) {
				finalBytes = append(finalBytes, dataBlocks[b][col])
			}
		}
	}
	for col := 0; col < eccLen; col++ {
		for b := 0; b < numBlocks; b++ {
			finalBytes = append(finalBytes, eccBlocks[b][col])
		}
	}

	// Build module grid
	size := 17 + 4*ver
	modules := newBoolGrid(size)
	isFunc := newBoolGrid(size)

	drawFinder(modules, isFunc, 0, 0)
	drawFinder(modules, isFunc, size-7, 0)
	drawFinder(modules, isFunc, 0, size-7)
	drawTiming(modules, isFunc, size)
	drawAlignment(modules, isFunc, sp.alignment, size)
	// Dark module
	modules[4*ver+9][8] = true
	isFunc[4*ver+9][8] = true
	reserveFormat(isFunc, size)
	if ver >= 7 {
		drawVersionInfo(modules, isFunc, ver, size)
	}

	placeData(modules, isFunc, finalBytes, size)

	// Pick best mask (0..7)
	bestMask := 0
	bestPenalty := 1 << 30
	for m := 0; m < 8; m++ {
		cand := cloneGrid(modules)
		applyMask(cand, isFunc, m, size)
		drawFormatInfo(cand, ecc, m, size)
		p := calcPenalty(cand, size)
		if p < bestPenalty {
			bestPenalty = p
			bestMask = m
		}
	}
	applyMask(modules, isFunc, bestMask, size)
	drawFormatInfo(modules, ecc, bestMask, size)

	return &QRCode{
		Version: ver,
		Size:    size,
		Modules: modules,
	}, nil
}

// SVG renders the QRCode as a crisp vector SVG string.
func (q *QRCode) SVG(pixelSize int, fgHex, bgHex string) string {
	if pixelSize <= 0 {
		pixelSize = 320
	}
	if fgHex == "" {
		fgHex = "#0f172a"
	}
	if bgHex == "" {
		bgHex = "#ffffff"
	}
	quiet := 4
	total := q.Size + quiet*2
	var b strings.Builder
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges">`,
		total, total, pixelSize, pixelSize)
	fmt.Fprintf(&b, `<rect width="%d" height="%d" fill="%s"/>`, total, total, bgHex)
	fmt.Fprintf(&b, `<path fill="%s" d="`, fgHex)
	for y := 0; y < q.Size; y++ {
		for x := 0; x < q.Size; x++ {
			if q.Modules[y][x] {
				fmt.Fprintf(&b, "M%d,%dh1v1h-1z", x+quiet, y+quiet)
			}
		}
	}
	b.WriteString(`"/></svg>`)
	return b.String()
}

// PNG renders the QRCode as PNG bytes.
func (q *QRCode) PNG(pixelSize int, fgHex, bgHex string) ([]byte, error) {
	if pixelSize < 128 {
		pixelSize = 256
	}
	if pixelSize > 2048 {
		pixelSize = 2048
	}
	fg := parseHexColor(fgHex, color.RGBA{15, 23, 42, 255})
	bg := parseHexColor(bgHex, color.RGBA{255, 255, 255, 255})
	quiet := 4
	total := q.Size + quiet*2
	scale := pixelSize / total
	if scale < 1 {
		scale = 1
	}
	dim := total * scale
	img := image.NewRGBA(image.Rect(0, 0, dim, dim))
	for y := 0; y < dim; y++ {
		my := y/scale - quiet
		for x := 0; x < dim; x++ {
			mx := x/scale - quiet
			c := bg
			if mx >= 0 && mx < q.Size && my >= 0 && my < q.Size && q.Modules[my][mx] {
				c = fg
			}
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func parseHexColor(s string, fallback color.RGBA) color.RGBA {
	s = strings.TrimPrefix(strings.TrimSpace(s), "#")
	if len(s) != 6 {
		return fallback
	}
	v, err := strconv.ParseUint(s, 16, 32)
	if err != nil {
		return fallback
	}
	return color.RGBA{R: uint8(v >> 16), G: uint8(v >> 8), B: uint8(v), A: 255}
}

type bitBuf struct{ b []bool }

func (bb *bitBuf) append(val, length int) {
	for i := length - 1; i >= 0; i-- {
		bb.b = append(bb.b, ((val>>i)&1) != 0)
	}
}

func (bb *bitBuf) bytes() []byte {
	n := (len(bb.b) + 7) / 8
	out := make([]byte, n)
	for i, bit := range bb.b {
		if bit {
			out[i/8] |= 1 << (7 - uint(i%8))
		}
	}
	return out
}

// Reed-Solomon over GF(256) with primitive polynomial 0x11D.
func gfMul(a, b byte) byte {
	var r byte
	for i := 0; i < 8; i++ {
		if (b & 1) != 0 {
			r ^= a
		}
		hi := (a & 0x80) != 0
		a <<= 1
		if hi {
			a ^= 0x1D
		}
		b >>= 1
	}
	return r
}

func rsGenerator(degree int) []byte {
	poly := make([]byte, degree)
	poly[degree-1] = 1
	root := byte(1)
	for i := 0; i < degree; i++ {
		for j := 0; j < degree; j++ {
			poly[j] = gfMul(poly[j], root)
			if j+1 < degree {
				poly[j] ^= poly[j+1]
			}
		}
		root = gfMul(root, 2)
	}
	return poly
}

func rsEncode(data []byte, degree int) []byte {
	gen := rsGenerator(degree)
	rem := make([]byte, degree)
	for _, b := range data {
		factor := b ^ rem[0]
		copy(rem, rem[1:])
		rem[degree-1] = 0
		for j := 0; j < degree; j++ {
			rem[j] ^= gfMul(gen[j], factor)
		}
	}
	return rem
}

func newBoolGrid(size int) [][]bool {
	g := make([][]bool, size)
	for i := range g {
		g[i] = make([]bool, size)
	}
	return g
}

func cloneGrid(src [][]bool) [][]bool {
	g := make([][]bool, len(src))
	for i := range src {
		g[i] = append([]bool(nil), src[i]...)
	}
	return g
}

func drawFinder(m, f [][]bool, x0, y0 int) {
	size := len(m)
	for dy := -1; dy <= 7; dy++ {
		for dx := -1; dx <= 7; dx++ {
			x, y := x0+dx, y0+dy
			if x < 0 || x >= size || y < 0 || y >= size {
				continue
			}
			f[y][x] = true
			if dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 {
				if dx == 0 || dx == 6 || dy == 0 || dy == 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4) {
					m[y][x] = true
				}
			}
		}
	}
}

func drawTiming(m, f [][]bool, size int) {
	for i := 8; i < size-8; i++ {
		bit := i%2 == 0
		m[6][i] = bit
		f[6][i] = true
		m[i][6] = bit
		f[i][6] = true
	}
}

func drawAlignment(m, f [][]bool, coords []int, size int) {
	if len(coords) == 0 {
		return
	}
	for _, cy := range coords {
		for _, cx := range coords {
			if (cx == 6 && cy == 6) || (cx == 6 && cy == size-7) || (cx == size-7 && cy == 6) {
				continue
			}
			for dy := -2; dy <= 2; dy++ {
				for dx := -2; dx <= 2; dx++ {
					x, y := cx+dx, cy+dy
					f[y][x] = true
					dist := maxInt(absInt(dx), absInt(dy))
					m[y][x] = dist != 1
				}
			}
		}
	}
}

func reserveFormat(f [][]bool, size int) {
	for i := 0; i <= 8; i++ {
		f[8][i] = true
		f[i][8] = true
	}
	for i := 0; i < 8; i++ {
		f[8][size-1-i] = true
		f[size-1-i][8] = true
	}
}

func drawFormatInfo(m [][]bool, ecc ECCLevel, mask, size int) {
	data := (formatECCBits[ecc] << 3) | mask
	rem := data
	for i := 0; i < 10; i++ {
		rem = (rem << 1) ^ ((rem >> 9) * 0x537)
	}
	bits := ((data << 10) | rem) ^ 0x5412

	// Copy 1: around top-left finder
	for i := 0; i <= 5; i++ {
		m[8][i] = ((bits >> i) & 1) != 0
	}
	m[8][7] = ((bits >> 6) & 1) != 0
	m[8][8] = ((bits >> 7) & 1) != 0
	m[7][8] = ((bits >> 8) & 1) != 0
	for i := 9; i < 15; i++ {
		m[14-i][8] = ((bits >> i) & 1) != 0
	}

	// Copy 2: bottom-left and top-right
	for i := 0; i < 8; i++ {
		m[size-1-i][8] = ((bits >> i) & 1) != 0
	}
	for i := 8; i < 15; i++ {
		m[8][size-15+i] = ((bits >> i) & 1) != 0
	}
}

func drawVersionInfo(m, f [][]bool, ver, size int) {
	rem := ver
	for i := 0; i < 12; i++ {
		rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
	}
	bits := (ver << 12) | rem
	for i := 0; i < 18; i++ {
		bit := ((bits >> i) & 1) != 0
		a := size - 11 + i%3
		b := i / 3
		m[a][b] = bit
		f[a][b] = true
		m[b][a] = bit
		f[b][a] = true
	}
}

func placeData(m, f [][]bool, data []byte, size int) {
	i := 0
	for right := size - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5
		}
		for vert := 0; vert < size; vert++ {
			for j := 0; j < 2; j++ {
				x := right - j
				upward := ((right + 1) & 2) == 0
				y := vert
				if upward {
					y = size - 1 - vert
				}
				if !f[y][x] && i < len(data)*8 {
					m[y][x] = ((data[i>>3] >> (7 - uint(i&7))) & 1) != 0
					i++
				}
			}
		}
	}
}

func applyMask(m, f [][]bool, mask, size int) {
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if f[y][x] {
				continue
			}
			var inv bool
			switch mask {
			case 0:
				inv = (x+y)%2 == 0
			case 1:
				inv = y%2 == 0
			case 2:
				inv = x%3 == 0
			case 3:
				inv = (x+y)%3 == 0
			case 4:
				inv = (x/3+y/2)%2 == 0
			case 5:
				inv = (x*y)%2+(x*y)%3 == 0
			case 6:
				inv = ((x*y)%2+(x*y)%3)%2 == 0
			case 7:
				inv = ((x+y)%2+(x*y)%3)%2 == 0
			}
			if inv {
				m[y][x] = !m[y][x]
			}
		}
	}
}

func calcPenalty(m [][]bool, size int) int {
	pen := 0
	// Rule 1: runs of 5+ same color
	for y := 0; y < size; y++ {
		run := 1
		for x := 1; x < size; x++ {
			if m[y][x] == m[y][x-1] {
				run++
				if run == 5 {
					pen += 3
				} else if run > 5 {
					pen++
				}
			} else {
				run = 1
			}
		}
	}
	for x := 0; x < size; x++ {
		run := 1
		for y := 1; y < size; y++ {
			if m[y][x] == m[y-1][x] {
				run++
				if run == 5 {
					pen += 3
				} else if run > 5 {
					pen++
				}
			} else {
				run = 1
			}
		}
	}
	// Rule 2: 2x2 blocks
	for y := 0; y < size-1; y++ {
		for x := 0; x < size-1; x++ {
			c := m[y][x]
			if m[y][x+1] == c && m[y+1][x] == c && m[y+1][x+1] == c {
				pen += 3
			}
		}
	}
	// Rule 4: balance dark modules
	dark := 0
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if m[y][x] {
				dark++
			}
		}
	}
	total := size * size
	k := absInt(dark*20 - total*10) / total
	pen += k * 10
	return pen
}

func absInt(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
