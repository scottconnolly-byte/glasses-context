#!/usr/bin/env node
/**
 * glasses-context bridge + MCP server
 *
 * Two responsibilities:
 *   1. WebSocket server (port 8765) — receives JPEG frames pushed by the iOS FindItApp
 *   2. MCP server (stdio) — exposes see_glasses() and glasses_status() tools to Claude Code
 *
 * The iPhone connects outbound to this server, so the Mac's corporate VPN routing
 * (which intercepts outbound private-IP traffic from the Mac) is not a problem.
 */

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} = require('@modelcontextprotocol/sdk/types.js');
const { WebSocketServer } = require('ws');

// ── Frame store ──────────────────────────────────────────────────────────────

let latestFrame = null;       // base64-encoded JPEG
let latestFrameTime = null;   // ISO timestamp
let iPhoneConnected = false;
let connectedClients = 0;

// ── WebSocket server — receives frames from iOS ──────────────────────────────

const WS_PORT = parseInt(process.env.BRIDGE_PORT || '8765', 10);
const DISPLAY_PORT = parseInt(process.env.DISPLAY_PORT || '8766', 10);

// If TUNNEL_URL is set (by start-tunnel.sh), log it so the iOS app knows where to connect
if (process.env.TUNNEL_URL) {
  log(`Tunnel URL for iOS: ${process.env.TUNNEL_URL}`);
}

// One WSS handles both paths: /frames (iOS) and /display (glasses web app)
const wss = new WebSocketServer({ port: WS_PORT });

// Second server for the display app connection (glasses Web App reads Claude's analysis)
const displayWss = new WebSocketServer({ port: DISPLAY_PORT });

let latestAnalysis = null;    // last Claude analysis text to send to display app
const displayClients = new Set();

displayWss.on('connection', (ws) => {
  displayClients.add(ws);
  if (latestAnalysis) {
    ws.send(JSON.stringify({ type: 'analysis', text: latestAnalysis }));
  }
  ws.on('close', () => displayClients.delete(ws));
});

function broadcastAnalysis(text) {
  latestAnalysis = text;
  const msg = JSON.stringify({ type: 'analysis', text });
  for (const client of displayClients) {
    if (client.readyState === 1 /* OPEN */) client.send(msg);
  }
}

wss.on('connection', (ws, req) => {
  iPhoneConnected = true;
  connectedClients++;
  log(`iOS connected (${connectedClients} client(s))`);

  ws.on('message', (data) => {
    // data is raw JPEG bytes
    latestFrame = Buffer.isBuffer(data) ? data.toString('base64') : Buffer.from(data).toString('base64');
    latestFrameTime = new Date().toISOString();
  });

  ws.on('close', () => {
    connectedClients--;
    if (connectedClients === 0) iPhoneConnected = false;
    log(`iOS disconnected (${connectedClients} client(s))`);
  });

  ws.on('error', (err) => log(`WebSocket error: ${err.message}`));
});

log(`Frame receiver listening on ws://localhost:${WS_PORT}`);
log(`Display app WebSocket on ws://localhost:${DISPLAY_PORT}`);

// ── MCP server — provides tools to Claude Code ───────────────────────────────

const mcpServer = new Server(
  { name: 'glasses-context', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'see_glasses',
      description:
        'Capture what the user is currently seeing through their Meta Ray-Ban glasses. ' +
        'Returns the latest camera frame as an image. Use this whenever you need visual context ' +
        'about the user\'s environment, screen, hardware, error messages, or anything physical.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'glasses_status',
      description: 'Check whether the Meta Ray-Ban glasses camera is connected and streaming frames.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'send_to_glasses',
      description:
        'Send a text message to display on the Meta Ray-Ban glasses display. ' +
        'Use this to show Claude\'s analysis, observations, or notes directly in the user\'s field of view.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Text to display on the glasses (keep it short — the display is 600x600)' },
        },
        required: ['text'],
      },
    },
  ],
}));

mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'see_glasses') {
    if (!latestFrame) {
      return {
        content: [{
          type: 'text',
          text: iPhoneConnected
            ? 'Connected but no frame received yet — glasses may not be actively capturing.'
            : 'Glasses not connected. Open FindItApp on iPhone and start capture.',
        }],
        isError: true,
      };
    }
    return {
      content: [
        { type: 'image', data: latestFrame, mimeType: 'image/jpeg' },
        { type: 'text', text: `Frame captured at ${latestFrameTime}` },
      ],
    };
  }

  if (name === 'glasses_status') {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          iPhoneConnected,
          hasFrame: latestFrame !== null,
          lastFrameTime: latestFrameTime,
          wsPort: WS_PORT,
          displayPort: DISPLAY_PORT,
        }, null, 2),
      }],
    };
  }

  if (name === 'send_to_glasses') {
    const text = (args && args.text) ? String(args.text) : '';
    broadcastAnalysis(text);
    return {
      content: [{ type: 'text', text: `Sent to glasses display: "${text}"` }],
    };
  }

  return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
});

const transport = new StdioServerTransport();
mcpServer.connect(transport).catch((err) => {
  log(`MCP connection error: ${err.message}`);
  process.exit(1);
});

function log(msg) {
  process.stderr.write(`[glasses-context] ${msg}\n`);
}
