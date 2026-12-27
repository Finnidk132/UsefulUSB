package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"sort"
)

const manifestXML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity version="1.0.0.0" processorArchitecture="amd64" name="UsefulUSB" type="win32"/>
  <description>UsefulUSB - Portables Windows-Toolkit</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2, PerMonitor</dpiAwareness>
    </windowsSettings>
  </application>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
      <supportedOS Id="{1f676c76-80e1-4239-95bb-83d0f6d0da78}"/>
      <supportedOS Id="{4a2f28e3-53b9-4441-ba9c-d69d4a4a6e38}"/>
      <supportedOS Id="{35138b9a-5d96-4fbd-8e2d-a2440225f93a}"/>
    </application>
  </compatibility>
</assembly>
`

func main() {
	sizes := []int{32, 64, 256}
	pngs := make([][]byte, len(sizes))
	for i, sz := range sizes {
		img := renderLogo(sz)
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			panic(err)
		}
		pngs[i] = buf.Bytes()
		if sz == 64 {
			if err := writeFile("internal/web/static/favicon.png", buf.Bytes()); err != nil {
				panic(err)
			}
		}
	}

	ico := buildICO(sizes, pngs)
	if err := writeFile("assets/icon.ico", ico); err != nil {
		panic(err)
	}

	syso := buildRsrcCOFF(sizes, pngs, []byte(manifestXML))
	for _, out := range []string{
		"cmd/usefulusb/rsrc_windows_amd64.syso",
		"cmd/installer/rsrc_windows_amd64.syso",
	} {
		if err := writeFile(out, syso); err != nil {
			panic(err)
		}
		fmt.Printf("Generated %s (%d bytes)\n", out, len(syso))
	}
	fmt.Printf("Generated assets/icon.ico (%d bytes)\n", len(ico))
}

func writeFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o644)
}

// renderLogo draws a crisp rounded-square gradient badge with a stylized USB stick & lightning spark.
func renderLogo(size int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	// Super-sample 2x2 for smooth edges
	ss := 2
	fsize := float64(size)
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			var rSum, gSum, bSum, aSum float64
			for sy := 0; sy < ss; sy++ {
				for sx := 0; sx < ss; sx++ {
					u := (float64(x) + (float64(sx)+0.5)/float64(ss)) / fsize
					v := (float64(y) + (float64(sy)+0.5)/float64(ss)) / fsize
					c := sampleLogo(u, v)
					af := float64(c.A) / 255.0
					rSum += float64(c.R) * af
					gSum += float64(c.G) * af
					bSum += float64(c.B) * af
					aSum += af
				}
			}
			n := float64(ss * ss)
			if aSum > 0 {
				img.SetNRGBA(x, y, color.NRGBA{
					R: clamp8(rSum / aSum),
					G: clamp8(gSum / aSum),
					B: clamp8(bSum / aSum),
					A: clamp8((aSum / n) * 255.0),
				})
			}
		}
	}
	return img
}

func sampleLogo(u, v float64) color.NRGBA {
	// Outer rounded square margin [0.05..0.95]
	if !inRoundedRect(u, v, 0.05, 0.05, 0.90, 0.90, 0.22) {
		return color.NRGBA{}
	}
	// Smooth diagonal gradient: deep indigo (#3730a3) -> electric indigo (#6366f1) -> cyan (#06b6d4)
	t := math.Max(0, math.Min(1, (u*0.65+v*0.65)-0.15))
	var bg color.NRGBA
	if t < 0.55 {
		k := t / 0.55
		bg = lerpColor(color.NRGBA{49, 46, 129, 255}, color.NRGBA{99, 102, 241, 255}, k)
	} else {
		k := (t - 0.55) / 0.45
		bg = lerpColor(color.NRGBA{99, 102, 241, 255}, color.NRGBA{6, 182, 212, 255}, k)
	}
	// Subtle inner top highlight
	if !inRoundedRect(u, v, 0.075, 0.075, 0.85, 0.85, 0.20) {
		bg = lerpColor(bg, color.NRGBA{255, 255, 255, 255}, 0.16)
	}
	// Subtle bottom glow
	dx, dy := u-0.78, v-0.80
	glow := math.Exp(-(dx*dx + dy*dy) * 9.0)
	bg = lerpColor(bg, color.NRGBA{103, 232, 249, 255}, glow*0.28)

	// Draw tilted-free crisp USB drive silhouette centered
	// Metal connector cap (top)
	if inRoundedRect(u, v, 0.37, 0.19, 0.26, 0.16, 0.03) {
		// Connector holes
		if inRoundedRect(u, v, 0.415, 0.235, 0.055, 0.065, 0.012) ||
			inRoundedRect(u, v, 0.53, 0.235, 0.055, 0.065, 0.012) {
			return lerpColor(bg, color.NRGBA{15, 23, 42, 255}, 0.65)
		}
		return color.NRGBA{226, 232, 240, 255}
	}
	// Main USB stick body
	if inRoundedRect(u, v, 0.30, 0.33, 0.40, 0.49, 0.08) {
		// Inner dark visor recess
		if inRoundedRect(u, v, 0.36, 0.41, 0.28, 0.27, 0.045) {
			// Crisp spark/bolt or tool bars inside
			if inBolt(u, v, 0.50, 0.545, 0.11) {
				return color.NRGBA{56, 189, 248, 255}
			}
			return color.NRGBA{15, 23, 42, 255}
		}
		// Status LED dot near bottom of stick body
		ldx, ldy := u-0.50, v-0.75
		if ldx*ldx+ldy*ldy < 0.028*0.028 {
			return color.NRGBA{52, 211, 153, 255}
		}
		return color.NRGBA{255, 255, 255, 255}
	}
	return bg
}

func inRoundedRect(u, v, x, y, w, h, r float64) bool {
	if u < x || u > x+w || v < y || v > y+h {
		return false
	}
	cx := math.Max(x+r, math.Min(u, x+w-r))
	cy := math.Max(y+r, math.Min(v, y+h-r))
	dx, dy := u-cx, v-cy
	return dx*dx+dy*dy <= r*r
}

func inBolt(u, v, cx, cy, s float64) bool {
	// Normalized coordinates inside lightning bolt
	x := (u - cx) / s
	y := (v - cy) / s
	// Upper triangle: (0.15, -0.85) -> (-0.55, 0.08) -> (0.05, 0.08)
	if pointInTri(x, y, 0.22, -0.92, -0.58, 0.10, 0.12, 0.10) {
		return true
	}
	// Lower triangle: (-0.12, -0.10) -> (0.58, -0.10) -> (-0.22, 0.92)
	if pointInTri(x, y, -0.12, -0.10, 0.58, -0.10, -0.22, 0.92) {
		return true
	}
	return false
}

func pointInTri(px, py, ax, ay, bx, by, cx, cy float64) bool {
	s1 := (px-bx)*(ay-by) - (ax-bx)*(py-by)
	s2 := (px-cx)*(by-cy) - (bx-cx)*(py-cy)
	s3 := (px-ax)*(cy-ay) - (cx-ax)*(py-ay)
	neg := (s1 < 0) || (s2 < 0) || (s3 < 0)
	pos := (s1 > 0) || (s2 > 0) || (s3 > 0)
	return !(neg && pos)
}

func lerpColor(a, b color.NRGBA, t float64) color.NRGBA {
	if t < 0 {
		t = 0
	}
	if t > 1 {
		t = 1
	}
	return color.NRGBA{
		R: clamp8(float64(a.R) + (float64(b.R)-float64(a.R))*t),
		G: clamp8(float64(a.G) + (float64(b.G)-float64(a.G))*t),
		B: clamp8(float64(a.B) + (float64(b.B)-float64(a.B))*t),
		A: clamp8(float64(a.A) + (float64(b.A)-float64(a.A))*t),
	}
}

func clamp8(v float64) uint8 {
	if v < 0 {
		return 0
	}
	if v > 255 {
		return 255
	}
	return uint8(math.Round(v))
}

func buildICO(sizes []int, pngs [][]byte) []byte {
	var buf bytes.Buffer
	// ICONDIR
	_ = binary.Write(&buf, binary.LittleEndian, uint16(0))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(len(sizes)))

	offset := uint32(6 + 16*len(sizes))
	for i, sz := range sizes {
		w := uint8(sz)
		h := uint8(sz)
		if sz == 256 {
			w, h = 0, 0
		}
		buf.WriteByte(w)
		buf.WriteByte(h)
		buf.WriteByte(0) // color count
		buf.WriteByte(0) // reserved
		_ = binary.Write(&buf, binary.LittleEndian, uint16(1))
		_ = binary.Write(&buf, binary.LittleEndian, uint16(32))
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(pngs[i])))
		_ = binary.Write(&buf, binary.LittleEndian, offset)
		offset += uint32(len(pngs[i]))
	}
	for _, p := range pngs {
		buf.Write(p)
	}
	return buf.Bytes()
}

type resEntry struct {
	typeID uint32
	nameID uint32
	langID uint32
	data   []byte
}

// buildRsrcCOFF generates a minimal AMD64 Windows COFF object with a .rsrc section
// containing RT_ICON, RT_GROUP_ICON, and RT_MANIFEST resources.
func buildRsrcCOFF(sizes []int, pngs [][]byte, manifest []byte) []byte {
	const (
		rtIcon      = 3
		rtGroupIcon = 14
		rtManifest  = 24
		langNeutral = 0x0409 // en-US standard default
	)

	var entries []resEntry
	// RT_ICON entries (IDs 1..N)
	for i, p := range pngs {
		entries = append(entries, resEntry{
			typeID: rtIcon,
			nameID: uint32(i + 1),
			langID: langNeutral,
			data:   p,
		})
	}
	// RT_GROUP_ICON (ID 1)
	var grp bytes.Buffer
	_ = binary.Write(&grp, binary.LittleEndian, uint16(0))
	_ = binary.Write(&grp, binary.LittleEndian, uint16(1))
	_ = binary.Write(&grp, binary.LittleEndian, uint16(len(sizes)))
	for i, sz := range sizes {
		w := uint8(sz)
		h := uint8(sz)
		if sz == 256 {
			w, h = 0, 0
		}
		grp.WriteByte(w)
		grp.WriteByte(h)
		grp.WriteByte(0)
		grp.WriteByte(0)
		_ = binary.Write(&grp, binary.LittleEndian, uint16(1))
		_ = binary.Write(&grp, binary.LittleEndian, uint16(32))
		_ = binary.Write(&grp, binary.LittleEndian, uint32(len(pngs[i])))
		_ = binary.Write(&grp, binary.LittleEndian, uint16(i+1))
	}
	entries = append(entries, resEntry{
		typeID: rtGroupIcon,
		nameID: 1,
		langID: langNeutral,
		data:   grp.Bytes(),
	})
	// RT_MANIFEST (ID 1)
	entries = append(entries, resEntry{
		typeID: rtManifest,
		nameID: 1,
		langID: langNeutral,
		data:   manifest,
	})

	// Build tree: typeID -> nameID -> langID -> *resEntry
	typeMap := map[uint32]map[uint32][]*resEntry{}
	for i := range entries {
		e := &entries[i]
		if typeMap[e.typeID] == nil {
			typeMap[e.typeID] = map[uint32][]*resEntry{}
		}
		typeMap[e.typeID][e.nameID] = append(typeMap[e.typeID][e.nameID], e)
	}
	var typeIDs []uint32
	for tid := range typeMap {
		typeIDs = append(typeIDs, tid)
	}
	sort.Slice(typeIDs, func(i, j int) bool { return typeIDs[i] < typeIDs[j] })

	// Calculate offsets inside .rsrc section:
	// Level 1: root dir (16 + 8*len(typeIDs))
	rootSize := 16 + 8*len(typeIDs)
	// Level 2: name dirs (one per typeID)
	typeDirOffset := map[uint32]uint32{}
	cur := uint32(rootSize)
	for _, tid := range typeIDs {
		typeDirOffset[tid] = cur
		cur += uint32(16 + 8*len(typeMap[tid]))
	}
	// Level 3: lang dirs (one per (typeID, nameID))
	type tnKey struct{ tid, nid uint32 }
	langDirOffset := map[tnKey]uint32{}
	for _, tid := range typeIDs {
		var nids []uint32
		for nid := range typeMap[tid] {
			nids = append(nids, nid)
		}
		sort.Slice(nids, func(i, j int) bool { return nids[i] < nids[j] })
		for _, nid := range nids {
			langDirOffset[tnKey{tid, nid}] = cur
			cur += uint32(16 + 8*len(typeMap[tid][nid]))
		}
	}
	// Data entries (16 bytes each)
	dataEntryOffset := make([]uint32, len(entries))
	for i := range entries {
		dataEntryOffset[i] = cur
		cur += 16
	}
	// Raw payloads (8-byte aligned)
	payloadOffset := make([]uint32, len(entries))
	for i := range entries {
		for cur%8 != 0 {
			cur++
		}
		payloadOffset[i] = cur
		cur += uint32(len(entries[i].data))
	}
	totalSize := cur
	rsrc := make([]byte, totalSize)

	writeDirHeader := func(off uint32, idCount int) {
		binary.LittleEndian.PutUint16(rsrc[off+14:], uint16(idCount))
	}
	writeDirEntry := func(off, id, targetOff uint32, isSubdir bool) {
		binary.LittleEndian.PutUint32(rsrc[off:], id)
		val := targetOff
		if isSubdir {
			val |= 0x80000000
		}
		binary.LittleEndian.PutUint32(rsrc[off+4:], val)
	}

	// Fill root dir
	writeDirHeader(0, len(typeIDs))
	for i, tid := range typeIDs {
		writeDirEntry(uint32(16+8*i), tid, typeDirOffset[tid], true)
	}
	// Fill name dirs, lang dirs, data entries
	var relocOffsets []uint32
	for _, tid := range typeIDs {
		var nids []uint32
		for nid := range typeMap[tid] {
			nids = append(nids, nid)
		}
		sort.Slice(nids, func(i, j int) bool { return nids[i] < nids[j] })
		tdOff := typeDirOffset[tid]
		writeDirHeader(tdOff, len(nids))
		for i, nid := range nids {
			ldOff := langDirOffset[tnKey{tid, nid}]
			writeDirEntry(tdOff+uint32(16+8*i), nid, ldOff, true)
			langs := typeMap[tid][nid]
			sort.Slice(langs, func(a, b int) bool { return langs[a].langID < langs[b].langID })
			writeDirHeader(ldOff, len(langs))
			for j, e := range langs {
				idx := -1
				for k := range entries {
					if &entries[k] == e {
						idx = k
						break
					}
				}
				deOff := dataEntryOffset[idx]
				writeDirEntry(ldOff+uint32(16+8*j), e.langID, deOff, false)
				// IMAGE_RESOURCE_DATA_ENTRY
				binary.LittleEndian.PutUint32(rsrc[deOff:], payloadOffset[idx]) // patched via ADDR32NB relocation
				binary.LittleEndian.PutUint32(rsrc[deOff+4:], uint32(len(e.data)))
				relocOffsets = append(relocOffsets, deOff)
				copy(rsrc[payloadOffset[idx]:], e.data)
			}
		}
	}

	// Assemble COFF object file (AMD64)
	// Header (20) + 1 Section Header (40) + Raw Data + Relocations (10*N) + Symbol Table (18) + String Table (4)
	const (
		coffMachineAMD64   = 0x8664
		scnCntInitData     = 0x00000040
		scnMemRead         = 0x40000000
		relAMD64Addr32NB   = 0x0003
		symStorageStatic   = 3
	)

	rawPtr := uint32(20 + 40)
	relocPtr := rawPtr + uint32(len(rsrc))
	symPtr := relocPtr + uint32(len(relocOffsets)*10)

	var out bytes.Buffer
	// IMAGE_FILE_HEADER
	_ = binary.Write(&out, binary.LittleEndian, uint16(coffMachineAMD64))
	_ = binary.Write(&out, binary.LittleEndian, uint16(1)) // NumberOfSections
	_ = binary.Write(&out, binary.LittleEndian, uint32(0)) // TimeDateStamp
	_ = binary.Write(&out, binary.LittleEndian, symPtr)    // PointerToSymbolTable
	_ = binary.Write(&out, binary.LittleEndian, uint32(1)) // NumberOfSymbols
	_ = binary.Write(&out, binary.LittleEndian, uint16(0)) // SizeOfOptionalHeader
	_ = binary.Write(&out, binary.LittleEndian, uint16(0)) // Characteristics

	// IMAGE_SECTION_HEADER (.rsrc)
	var secName [8]byte
	copy(secName[:], ".rsrc")
	out.Write(secName[:])
	_ = binary.Write(&out, binary.LittleEndian, uint32(0))             // VirtualSize
	_ = binary.Write(&out, binary.LittleEndian, uint32(0))             // VirtualAddress
	_ = binary.Write(&out, binary.LittleEndian, uint32(len(rsrc)))     // SizeOfRawData
	_ = binary.Write(&out, binary.LittleEndian, rawPtr)                // PointerToRawData
	_ = binary.Write(&out, binary.LittleEndian, relocPtr)              // PointerToRelocations
	_ = binary.Write(&out, binary.LittleEndian, uint32(0))             // PointerToLinenumbers
	_ = binary.Write(&out, binary.LittleEndian, uint16(len(relocOffsets)))
	_ = binary.Write(&out, binary.LittleEndian, uint16(0))
	_ = binary.Write(&out, binary.LittleEndian, uint32(scnCntInitData|scnMemRead))

	// Raw .rsrc data
	out.Write(rsrc)

	// Relocations (IMAGE_RELOCATION, 10 bytes each) referencing symbol 0 (.rsrc)
	for _, rOff := range relocOffsets {
		_ = binary.Write(&out, binary.LittleEndian, rOff)
		_ = binary.Write(&out, binary.LittleEndian, uint32(0)) // SymbolTableIndex = 0
		_ = binary.Write(&out, binary.LittleEndian, uint16(relAMD64Addr32NB))
	}

	// Symbol table: 1 symbol for .rsrc section (18 bytes)
	out.Write(secName[:])
	_ = binary.Write(&out, binary.LittleEndian, uint32(0)) // Value
	_ = binary.Write(&out, binary.LittleEndian, int16(1))  // SectionNumber = 1
	_ = binary.Write(&out, binary.LittleEndian, uint16(0)) // Type
	out.WriteByte(symStorageStatic)
	out.WriteByte(0) // NumberOfAuxSymbols

	// Empty string table (4-byte size)
	_ = binary.Write(&out, binary.LittleEndian, uint32(4))

	return out.Bytes()
}
