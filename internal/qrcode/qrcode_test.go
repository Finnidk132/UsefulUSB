package qrcode

import (
	"bytes"
	"image/png"
	"strings"
	"testing"
)

func TestQRCodeEncodeAndRender(t *testing.T) {
	qr, err := Encode("https://github.com/Finnidk132/UsefulUSB", ECCM)
	if err != nil {
		t.Fatalf("Encode failed: %v", err)
	}
	if qr.Version < 1 || qr.Version > 10 {
		t.Fatalf("unexpected version %d", qr.Version)
	}
	if qr.Size != 17+4*qr.Version {
		t.Fatalf("unexpected size %d for version %d", qr.Size, qr.Version)
	}
	// Verify finder pattern top-left corner dark modules
	if !qr.Modules[0][0] || !qr.Modules[0][6] || !qr.Modules[6][0] || !qr.Modules[6][6] {
		t.Fatalf("invalid top-left finder corners")
	}
	if qr.Modules[1][1] || !qr.Modules[3][3] {
		t.Fatalf("invalid top-left finder interior")
	}

	svg := qr.SVG(300, "#000000", "#ffffff")
	if !strings.HasPrefix(svg, "<svg ") || !strings.HasSuffix(svg, "</svg>") {
		t.Fatalf("invalid SVG output")
	}

	pngBytes, err := qr.PNG(256, "#111827", "#ffffff")
	if err != nil {
		t.Fatalf("PNG render failed: %v", err)
	}
	img, err := png.Decode(bytes.NewReader(pngBytes))
	if err != nil {
		t.Fatalf("PNG decode failed: %v", err)
	}
	if img.Bounds().Dx() <= 0 || img.Bounds().Dy() <= 0 {
		t.Fatalf("invalid PNG bounds")
	}
}

func TestWiFiPayload(t *testing.T) {
	got := WiFiPayload("My;Home:Net", "p\\a:s;s", "WPA", false)
	want := `WIFI:T:WPA;S:My\;Home\:Net;P:p\\a\:s\;s;H:false;;`
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}
