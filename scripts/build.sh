#!/usr/bin/env bash
set -euo pipefail

VER="${1:-1.1.0}"
DATE="$(date -u +%Y-%m-%d)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> [1/8] Generating icons & Windows .syso resources..."
go run ./tools/genrsrc

echo "==> [2/8] Syncing catalog.json..."
cp -f internal/apps/catalog.json catalog.json

echo "==> [3/8] Running Go unit tests & pure-JS crypto/QR tests..."
go test ./internal/...
if command -v node >/dev/null 2>&1; then
  node zeroexe/test_crypto_qr.mjs
fi

mkdir -p dist cmd/installer/payload
rm -f dist/*

echo "==> [4/8] Building Smart-App-Control-safe Zero-EXE Edition (dist/UsefulUSB.html)..."
go run ./tools/bundle_zeroexe -version "$VER" -out dist/UsefulUSB.html

echo "==> [5/8] Packaging Smart App Control Windows kit..."
SAC_ZIP="UsefulUSB_v${VER}_SmartAppControl_Windows.zip"
STAGE="dist/_sac_stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -f dist/UsefulUSB.html assets/icon.ico LIESMICH.txt "$STAGE/"
for f in zeroexe/scripts/*.bat; do
  base="$(basename "$f")"
  # Ensure Windows CRLF line endings
  python3 -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'); open(sys.argv[2],'wb').write(d)" "$f" "$STAGE/$base"
done
(cd "$STAGE" && zip -q -9 "../$SAC_ZIP" *)
rm -rf "$STAGE"

LDFLAGS="-H=windowsgui -s -w -X github.com/Finnidk132/UsefulUSB/internal/version.Version=${VER} -X github.com/Finnidk132/UsefulUSB/internal/version.BuildDate=${DATE}"

echo "==> [6/8] Building optional native Go binaries (UsefulUSB.exe & UsefulUSB-Installer.exe)..."
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="$LDFLAGS" -o dist/UsefulUSB.exe ./cmd/usefulusb
gzip -9 -c dist/UsefulUSB.exe > cmd/installer/payload/UsefulUSB.exe.gz
cp -f assets/icon.ico cmd/installer/payload/icon.ico
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="$LDFLAGS" -o dist/UsefulUSB-Installer.exe ./cmd/installer

echo "==> [7/8] Verifying PE32+ Windows GUI binaries..."
go run ./tools/verify_pe dist/UsefulUSB.exe dist/UsefulUSB-Installer.exe

echo "==> [8/8] Packaging EXE ZIP & SHA-256 checksums..."
cp -f catalog.json dist/catalog.json
ZIP_NAME="UsefulUSB_v${VER}_Windows.zip"
cp -f LIESMICH.txt dist/LIESMICH.txt
(cd dist && zip -q -9 "$ZIP_NAME" UsefulUSB-Installer.exe UsefulUSB.exe LIESMICH.txt)
rm -f dist/LIESMICH.txt
(cd dist && sha256sum UsefulUSB.html "$SAC_ZIP" UsefulUSB.exe UsefulUSB-Installer.exe "$ZIP_NAME" > checksums.txt)

echo ""
echo "Build complete!"
ls -lh dist/
cat dist/checksums.txt
