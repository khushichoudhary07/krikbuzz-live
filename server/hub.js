// WebSocket fan-out with gap-free replay.
import { WebSocketServer } from 'ws';
import { Ball } from './models.js';

export function createHub(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const clients = new Set();

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => connect(ws, url.searchParams));
  });

  function send(ws, data) {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > 8_000_000) return ws.terminate(); // too slow; it can reconnect with since
    ws.send(data);
  }

  // 1. Start buffering live messages BEFORE reading the database.
  // 2. Send the stored balls after `since`.
  // 3. Flush the buffer, skipping balls already sent. Then go live.
  async function connect(ws, params) {
    const client = { ws, matchId: params.get('matchId') || 'demo', buffer: [] };
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => clients.delete(client));
    clients.add(client);

    const raw = params.get('since');
    const since = raw === null ? null : Number(raw);
    let lastSent = 0;
    try {
      if (since !== null && Number.isFinite(since)) {
        const cursor = Ball.find({ matchId: client.matchId, seq: { $gt: since } }, { _id: 0 }).sort({ seq: 1 }).lean().cursor();
        for await (const b of cursor) {
          send(ws, JSON.stringify({ type: 'ball', ...b }));
          lastSent = b.seq;
        }
      }
      for (const msg of client.buffer) {
        if (msg.type === 'ball' && msg.seq <= lastSent) continue;
        send(ws, JSON.stringify(msg));
      }
      client.buffer = null;
    } catch (err) {
      console.error('replay failed', err.message);
      ws.close(1011);
    }
  }

  const heartbeat = setInterval(() => {
    for (const { ws } of clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);

  return {
    broadcast(msg, matchId = 'demo') {
      const data = JSON.stringify(msg); // serialise once for all fans
      for (const c of clients) {
        if (c.matchId !== matchId) continue;
        if (c.buffer) c.buffer.push(msg);
        else send(c.ws, data);
      }
    },
    size: () => clients.size,
    close() { clearInterval(heartbeat); for (const { ws } of clients) ws.terminate(); wss.close(); },
  };
}
