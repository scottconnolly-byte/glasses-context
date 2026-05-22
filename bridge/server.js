#!/usr/bin/env node
/**
 * glasses-context bridge + MCP server
 *
 * Single HTTP server on port 8765 handles two WebSocket paths:
 *   /frames  — iOS FindItApp pushes JPEG frames here
 *   /display — glasses Web App connects here to receive Claude's analysis
 *
 * One cloudflared tunnel covers both paths.
 * MCP server communicates over stdio with Claude Code.
 */

const http = require('http');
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
let frameClientCount = 0;

let latestAnalysis = null;
const displayClients = new Set();

const WS_PORT = parseInt(process.env.BRIDGE_PORT || '8765', 10);

if (process.env.TUNNEL_URL) {
  log(`Tunnel URL: ${process.env.TUNNEL_URL}`);
}

// ── Single HTTP server, two WebSocket paths ──────────────────────────────────

const httpServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('glasses-context bridge\n');
});

const wss = new WebSocketServer({ noServer: true });

httpServer.on('upgrade', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (ws) => {
    if (req.url === '/frames') {
      handleFrameClient(ws);
    } else if (req.url === '/display') {
      handleDisplayClient(ws);
    } else {
      ws.close(1008, 'Unknown path');
    }
  });
});

httpServer.listen(WS_PORT, () => {
  log(`Listening on port ${WS_PORT} (/frames for iOS, /display for glasses)`);
});

function handleFrameClient(ws) {
  iPhoneConnected = true;
  frameClientCount++;
  log(`iOS connected (${frameClientCount} client(s))`);

  ws.on('message', (data) => {
    latestFrame = Buffer.isBuffer(data) ? data.toString('base64') : Buffer.from(data).toString('base64');
    latestFrameTime = new Date().toISOString();
  });

  ws.on('close', () => {
    frameClientCount--;
    if (frameClientCount === 0) iPhoneConnected = false;
    log(`iOS disconnected (${frameClientCount} client(s))`);
  });

  ws.on('error', (err) => log(`Frame client error: ${err.message}`));
}

function handleDisplayClient(ws) {
  displayClients.add(ws);
  log(`Display client connected (${displayClients.size} total)`);
  if (latestAnalysis) {
    ws.send(JSON.stringify({ type: 'analysis', text: latestAnalysis }));
  }
  ws.on('close', () => {
    displayClients.delete(ws);
    log(`Display client disconnected (${displayClients.size} total)`);
  });
  ws.on('error', (err) => log(`Display client error: ${err.message}`));
}

function broadcastAnalysis(text) {
  latestAnalysis = text;
  const msg = JSON.stringify({ type: 'analysis', text });
  for (const client of displayClients) {
    if (client.readyState === 1 /* OPEN */) client.send(msg);
  }
}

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
        'Send a short text message to display on the Meta Ray-Ban glasses. ' +
        'Use this to show Claude\'s analysis or observations directly in the user\'s field of view.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Text to display on the glasses (keep it concise)' },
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
            ? 'Connected but no frame yet — glasses may not be actively capturing.'
            : 'Glasses not connected. Open FindItApp on iPhone, paste the tunnel URL, and start capture.',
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
          displayClients: displayClients.size,
          port: WS_PORT,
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
  log(`MCP error: ${err.message}`);
  process.exit(1);
});

function log(msg) {
  process.stderr.write(`[glasses-context] ${msg}\n`);
}
