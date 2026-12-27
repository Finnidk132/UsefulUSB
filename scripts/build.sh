#!/usr/bin/env bash
set -euo pipefail

VER="${1:-1.2.0}"
DATE="$(date -u +%Y-%m-%d)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

NODE_VER="v22.24.0"
NODE_URL="https://nodejs.org/dist/${NODE_VER}/win-x64/node.exe"
NODE_SHA256="f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825"
NODE_CACHE=".cache/node-${NODE_VER}-win-x64.exe"

echo "==> [1/9] Generating icons & Windows .syso resources..."
go run ./tools/genrsrc

echo "==> [2/9] Syncing catalog.json..."
cp -f internal/apps/catalog.json catalog.json

echo "==> [3/9] Running Go, pure-JS crypto/QR, and Node desktop tests..."
go test ./internal/...
if command -v node >/dev/null 2>&1; then
  node zeroexe/test_crypto_qr.mjs
  node --test nodeapp/test/nodeapp.test.mjs
fi

mkdir -p dist cmd/installer/payload .cache
rm -rf dist/*

echo "==> [4/9] Ensuring officially signed OpenJS node.exe (${NODE_VER})..."
if [[ ! -f "$NODE_CACHE" ]]; then
  curl -fSL "$NODE_URL" -o "$NODE_CACHE"
fi
echo "${NODE_SHA256}  ${NODE_CACHE}" | sha256sum -c -
go run ./tools/verify_pe -gui=false -signed "$NODE_CACHE"

echo "==> [5/9] Building UsefulUSB Desktop Edition (AppBundle + full signed-runtime ZIP)..."
APP_STAGE="dist/_app_stage"
rm -rf "$APP_STAGE"
mkdir -p "$APP_STAGE/app/lib" "$APP_STAGE/app/ui" "$APP_STAGE/app/installer_ui"
cp -f nodeapp/server.mjs nodeapp/installer.mjs "$APP_STAGE/app/"
cp -f nodeapp/lib/*.mjs "$APP_STAGE/app/lib/"
cp -f zeroexe/qr.js "$APP_STAGE/app/qr.js"
cp -f catalog.json "$APP_STAGE/app/catalog.json"
cp -f internal/web/static/* "$APP_STAGE/app/ui/"
cp -f cmd/installer/web/index.html "$APP_STAGE/app/installer_ui/index.html"
cat > "$APP_STAGE/app/version.json" <<EOF
{
  "version": "${VER}",
  "repo": "Finnidk132/UsefulUSB",
  "buildDate": "${DATE}"
}
EOF

# AppBundle (~100 KB) for instant Smart-App-Control-safe auto-updates
(cd "$APP_STAGE" && zip -q -9 "../UsefulUSB_AppBundle.zip" -r app)

# Full Desktop ZIP (signed runtime/node.exe + app/ + launchers + icon.ico + LIESMICH.txt)
DESK_ZIP="UsefulUSB_Desktop_v${VER}_Windows.zip"
mkdir -p "$APP_STAGE/runtime"
cp -f "$NODE_CACHE" "$APP_STAGE/runtime/node.exe"
cp -f assets/icon.ico LIESMICH.txt "$APP_STAGE/"
for f in nodeapp/scripts/*.bat; do
  base="$(basename "$f")"
  python3 -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'); open(sys.argv[2],'wb').write(d)" "$f" "$APP_STAGE/$base"
done
(cd "$APP_STAGE" && zip -q -6 "../$DESK_ZIP" -r runtime app UsefulUSB_Installer.bat Start_UsefulUSB.bat icon.ico LIESMICH.txt)
rm -rf "$APP_STAGE"

echo "==> [6/9] Building standalone Zero-EXE HTML Edition (dist/UsefulUSB.html)..."
go run ./tools/bundle_zeroexe -version "$VER" -out dist/UsefulUSB.html
SAC_ZIP="UsefulUSB_v${VER}_SmartAppControl_Windows.zip"
SAC_STAGE="dist/_sac_stage"
rm -rf "$SAC_STAGE"
mkdir -p "$SAC_STAGE"
cp -f dist/UsefulUSB.html assets/icon.ico LIESMICH.txt "$SAC_STAGE/"
for f in zeroexe/scripts/*.bat; do
  base="$(basename "$f")"
  python3 -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n').replace(b'\n',b'\r\n'); open(sys.argv[2],'wb').write(d)" "$f" "$SAC_STAGE/$base"
done
(cd "$SAC_STAGE" && zip -q -9 "../$SAC_ZIP" *)
rm -rf "$SAC_STAGE"

LDFLAGS="-H=windowsgui -s -w -X github.com/Finnidk132/UsefulUSB/internal/version.Version=${VER} -X github.com/Finnidk132/UsefulUSB/internal/version.BuildDate=${DATE}"

echo "==> [7/9] Building optional native Go binaries (for PCs without Smart App Control)..."
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="$LDFLAGS" -o dist/UsefulUSB.exe ./cmd/usefulusb
gzip -9 -c dist/UsefulUSB.exe > cmd/installer/payload/UsefulUSB.exe.gz
cp -f assets/icon.ico cmd/installer/payload/icon.ico
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags="$LDFLAGS" -o dist/UsefulUSB-Installer.exe ./cmd/installer

echo "==> [8/9] Verifying PE32+ Windows GUI binaries..."
go run ./tools/verify_pe dist/UsefulUSB.exe dist/UsefulUSB-Installer.exe

echo "==> [9/9] Packaging optional EXE ZIP & SHA-256 checksums..."
cp -f catalog.json dist/catalog.json
ZIP_NAME="UsefulUSB_v${VER}_Windows.zip"
cp -f LIESMICH.txt dist/LIESMICH.txt
(cd dist && zip -q -9 "$ZIP_NAME" UsefulUSB-Installer.exe UsefulUSB.exe LIESMICH.txt)
rm -f dist/LIESMICH.txt
(cd dist && sha256sum "$DESK_ZIP" UsefulUSB_AppBundle.zip UsefulUSB.html "$SAC_ZIP" UsefulUSB.exe UsefulUSB-Installer.exe "$ZIP_NAME" > checksums.txt)

echo ""
echo "Build complete!"
ls -lh dist/
cat dist/checksums.txt
