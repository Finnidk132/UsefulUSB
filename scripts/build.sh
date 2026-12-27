#!/usr/bin/env bash
set -euo pipefail

VER="${1:-1.0.0}"
DATE="$(date -u +%Y-%m-%d)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> [1/7] Generating icons & Windows .syso resources..."
go run ./tools/genrsrc

echo "==> [2/7] Syncing catalog.json..."
cp -f internal/apps/catalog.json catalog.json

echo "==> [3/7] Running Go unit tests..."
go test ./internal/...

mkdir -p dist cmd/installer/payload
rm -f dist/*

LDFLAGS="-H=windowsgui -s -w -X github.com/Finnidk132/UsefulUSB/internal/version.Version=${VER} -X github.com/Finnidk132/UsefulUSB/internal/version.BuildDate=${DATE}"

echo "==> [4/7] Building dist/UsefulUSB.exe (Windows amd64)..."
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="$LDFLAGS" -o dist/UsefulUSB.exe ./cmd/usefulusb

echo "==> [5/7] Embedding payload and building dist/UsefulUSB-Installer.exe..."
gzip -9 -c dist/UsefulUSB.exe > cmd/installer/payload/UsefulUSB.exe.gz
cp -f assets/icon.ico cmd/installer/payload/icon.ico
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="$LDFLAGS" -o dist/UsefulUSB-Installer.exe ./cmd/installer

echo "==> [6/7] Verifying PE32+ Windows GUI binaries..."
go run ./tools/verify_pe dist/UsefulUSB.exe dist/UsefulUSB-Installer.exe

echo "==> [7/7] Packaging ZIP & SHA-256 checksums..."
cp -f catalog.json dist/catalog.json
ZIP_NAME="UsefulUSB_v${VER}_Windows.zip"
cp -f LIESMICH.txt dist/LIESMICH.txt
(cd dist && zip -q -9 "$ZIP_NAME" UsefulUSB-Installer.exe UsefulUSB.exe LIESMICH.txt)
rm -f dist/LIESMICH.txt
(cd dist && sha256sum UsefulUSB.exe UsefulUSB-Installer.exe "$ZIP_NAME" > checksums.txt)

echo ""
echo "Build complete!"
ls -lh dist/
cat dist/checksums.txt
