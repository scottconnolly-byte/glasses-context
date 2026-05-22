#!/bin/bash
# Start the glasses-context bridge server with a cloudflared tunnel.
# The tunnel URL is what you configure in the iPhone's FindItApp (bridgeHost setting).
#
# Usage: ./start.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NODE="$HOME/node/bin/node"
CLOUDFLARED="$HOME/cloudflared"
WS_PORT="${BRIDGE_PORT:-8765}"
TUNNEL_LOG="/tmp/cloudflared-glasses.log"

echo "[glasses-context] Starting bridge server on port $WS_PORT..."
echo "[glasses-context] Starting cloudflared tunnel..."

# Start cloudflared in background, capture its output to extract the URL
"$CLOUDFLARED" tunnel --url "ws://localhost:$WS_PORT" \
  --no-autoupdate \
  > "$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!

# Wait for the public URL to appear in the log
echo "[glasses-context] Waiting for tunnel URL..."
TUNNEL_URL=""
for i in $(seq 1 20); do
  sleep 1
  TUNNEL_URL=$(grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" 2>/dev/null | head -1 || true)
  if [ -n "$TUNNEL_URL" ]; then
    break
  fi
done

if [ -z "$TUNNEL_URL" ]; then
  echo "[glasses-context] ERROR: Could not get tunnel URL. Check $TUNNEL_LOG"
  cat "$TUNNEL_LOG"
  kill $TUNNEL_PID 2>/dev/null
  exit 1
fi

WS_TUNNEL_URL="${TUNNEL_URL/https:/wss:}"

echo ""
echo "╔══════════════════════════════════════════════════════╗"
echo "  Tunnel ready!"
echo ""
echo "  1. FindItApp bridge URL (paste into app settings):"
echo "     ${WS_TUNNEL_URL}/frames"
echo ""
echo "  2. Glasses display Web App URL (add to glasses):"
echo "     ${TUNNEL_URL}?ws=${WS_TUNNEL_URL}/display"
echo "╚══════════════════════════════════════════════════════╝"
echo ""

# Start the bridge + MCP server (foreground)
cleanup() {
  kill $TUNNEL_PID 2>/dev/null
  echo "[glasses-context] Stopped."
}
trap cleanup EXIT INT TERM

TUNNEL_URL="$WS_TUNNEL_URL" exec "$NODE" "$SCRIPT_DIR/server.js"
