const DISPLAY_WS = 'ws://' + (new URLSearchParams(location.search).get('host') || 'localhost') + ':8766';

const connDot   = document.getElementById('conn-dot');
const connLabel = document.getElementById('conn-label');
const idleState = document.getElementById('idle-state');
const analysisState = document.getElementById('analysis-state');
const analysisText  = document.getElementById('analysis-text');
const analysisTime  = document.getElementById('analysis-time');

let ws;
let reconnectTimer;

function connect() {
  ws = new WebSocket(DISPLAY_WS);

  ws.onopen = () => {
    connDot.className = 'dot connected';
    connLabel.textContent = 'Claude connected';
    clearTimeout(reconnectTimer);
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'analysis' && msg.text) {
        showAnalysis(msg.text);
      }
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

// D-pad: no interactive elements to navigate — just display
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'Backspace') {
    // Return to idle
    idleState.classList.remove('hidden');
    analysisState.classList.add('hidden');
  }
});

connect();
