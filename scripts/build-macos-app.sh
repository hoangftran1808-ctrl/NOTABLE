#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="KemNote Pixel"
DESKTOP_APP_PATH="/Users/huyhoang/Desktop/${APP_NAME}.app"
CONTENTS_DIR="${DESKTOP_APP_PATH}/Contents"
MACOS_DIR="${CONTENTS_DIR}/MacOS"
RESOURCES_DIR="${CONTENTS_DIR}/Resources"
WEBAPP_DIR="${RESOURCES_DIR}/webapp"
ICON_SOURCE="${PROJECT_DIR}/assets/icon-source.png"
TMP_ICONSET="/tmp/KemNoteIcon_$$.iconset"

echo "==> [1/6] Building Web Studio Frontend (TypeScript + Vite)..."
cd "${PROJECT_DIR}"
npm run build

echo "==> [2/6] Checking AppIcon source at ${ICON_SOURCE}..."
if [ -f "${ICON_SOURCE}" ]; then
  echo "    Found existing assets/icon-source.png (preserving as-is)."
else
  echo "    assets/icon-source.png not found -> generating artistic fallback icon..."
  swift "${PROJECT_DIR}/scripts/generate-fallback-icon.swift"
fi

echo "==> [3/6] Preparing macOS App Bundle structure at ${DESKTOP_APP_PATH}..."
rm -rf "${DESKTOP_APP_PATH}"
mkdir -p "${MACOS_DIR}" "${WEBAPP_DIR}"

echo "==> [4/6] Building AppIcon.icns via sips & iconutil..."
rm -rf "${TMP_ICONSET}"
mkdir -p "${TMP_ICONSET}"

/usr/bin/sips -z 16 16     "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_16x16.png"      >/dev/null
/usr/bin/sips -z 32 32     "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_16x16@2x.png"   >/dev/null
/usr/bin/sips -z 32 32     "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_32x32.png"      >/dev/null
/usr/bin/sips -z 64 64     "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_32x32@2x.png"   >/dev/null
/usr/bin/sips -z 128 128   "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_128x128.png"    >/dev/null
/usr/bin/sips -z 256 256   "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_128x128@2x.png" >/dev/null
/usr/bin/sips -z 256 256   "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_256x256.png"    >/dev/null
/usr/bin/sips -z 512 512   "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_256x256@2x.png" >/dev/null
/usr/bin/sips -z 512 512   "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_512x512.png"    >/dev/null
/usr/bin/sips -z 1024 1024 "${ICON_SOURCE}" --out "${TMP_ICONSET}/icon_512x512@2x.png" >/dev/null

/usr/bin/iconutil -c icns "${TMP_ICONSET}" -o "${RESOURCES_DIR}/AppIcon.icns"
rm -rf "${TMP_ICONSET}"

echo "==> [5/6] Copying Web Studio dist & writing Info.plist..."
cp -R "${PROJECT_DIR}/dist/"* "${WEBAPP_DIR}/"

cat > "${CONTENTS_DIR}/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>vi</string>
  <key>CFBundleDisplayName</key>
  <string>KemNote Pixel</string>
  <key>CFBundleExecutable</key>
  <string>KemNotePixel</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.antigravity.kemnotepixel</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>KemNote Pixel</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

echo "==> [6/6] Compiling Native Swift Host & signing macOS Bundle..."
swiftc -O -swift-version 5 \
  "${PROJECT_DIR}/macos/KemNoteApp.swift" \
  -framework Cocoa \
  -framework WebKit \
  -framework Vision \
  -framework Network \
  -o "${MACOS_DIR}/KemNotePixel"

chmod +x "${MACOS_DIR}/KemNotePixel"
codesign --force --deep --sign - "${DESKTOP_APP_PATH}"
touch "${DESKTOP_APP_PATH}"

echo "============================================================"
echo "✅ Successfully built: ${DESKTOP_APP_PATH}"
echo "============================================================"
