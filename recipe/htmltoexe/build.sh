#!/usr/bin/env bash
set -euo pipefail

WEBVIEW_INC="$REQUIREMENTS_DIR/webview/core/include"
WEBVIEW_SRC="$REQUIREMENTS_DIR/webview/core/src/webview.cc"
NUPKG_PATH="$REQUIREMENTS_DIR/webview2/microsoft.web.webview2.1.0.4314.35.nupkg"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

WV2_EXTRACT="$TMP_DIR/wv2"
mkdir -p "$WV2_EXTRACT" "$TMP_DIR/compat"
unzip -q "$NUPKG_PATH" -d "$WV2_EXTRACT"
WEBVIEW2_INC="$WV2_EXTRACT/build/native/include"

# webview2 #include eventToken, so we make it empty.
cat > "$TMP_DIR/compat/EventToken.h" <<'EOF'
#ifndef __EVENTTOKEN_H__
#define __EVENTTOKEN_H__
#include <stdint.h>
typedef struct EventRegistrationToken {
  int64_t value;
} EventRegistrationToken;
#endif
EOF

x86_64-w64-mingw32-clang \
  -std=c17 -Os -DWEBVIEW_STATIC \
  -I"$WEBVIEW_INC" -I"$WEBVIEW2_INC" -I"$TMP_DIR/compat" \
  -x c "$RECIPE_DIR/stub.c" -c -o "$TMP_DIR/stub.o"

x86_64-w64-mingw32-clang++ \
  -std=c++17 -Os -DWEBVIEW_STATIC \
  -I"$WEBVIEW_INC" -I"$WEBVIEW2_INC" -I"$TMP_DIR/compat" \
  -x c++ "$WEBVIEW_SRC" -c -o "$TMP_DIR/webview.o"

x86_64-w64-mingw32-clang++ \
  -Os -s -mwindows -Wl,--no-insert-timestamp \
  "$TMP_DIR/stub.o" "$TMP_DIR/webview.o" \
  -Wl,-Bstatic -lc++ -lc++abi -lunwind -Wl,-Bdynamic \
  -ladvapi32 -lole32 -lshell32 -lshlwapi -luser32 -lversion \
  -o "$OUT_DIR/stub.exe"