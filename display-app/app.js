// Connect to the bridge server's /display path.
// The wss:// URL is passed as ?ws=wss://xxx.trycloudflare.com/display
// so the same deployed app works with any tunnel without redeploying.
const params = new URLSearchParams(location.search);
const WS_URL = params.get('ws') || 'ws://localhost:8765/display';

const connDot   = document.getElementById('conn-dot');
const connLabel = document.getElementById('conn-label');
const idleState = document.getElementById('idle-state');
const analysisState = document.getElementById('analysis-state');
const analysisText  = document.getElementById('analysis-text');
const analysisTime  = document.getElementById('analysis-time');

let ws;
let reconnectTimer;

function connect() {
  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    connDot.className = 'dot connected';
    connLabel.textContent = 'Claude connected';
    clearTimeout(reconnectTimer);
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'analysis' && msg.text) showAnalysis(msg.text);
    } catch (_) {}
  };

  ws.onclose = () => {
    connDot.className = 'dot disconnected';
    connLabel.textContent = 'Reconnecting…';
    reconnectTimer = setTimeout(connect, 3000);
  };

  ws.onerror = () => {
    connDot.className = 'dot error';
    connLabel.textContent = 'Connection error';
  };
}

function showAnalysis(text) {
  idleState.classList.add('hidden');
  analysisState.classList.remove('hidden');
  analysisText.textContent = text;
  analysisTime.textContent = new Date().toLocaleTimeString();
}

// Back/Escape returns to idle
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'Backspace') {
    idleState.classList.remove('hidden');
    analysisState.classList.add('hidden');
  }
});

connect();
