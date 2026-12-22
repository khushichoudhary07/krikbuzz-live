// 50 fans on a running server:  node test/load.js https://your-app.example.com
import WebSocket from 'ws';

const base = (process.argv[2] || 'http://localhost:3000').replace(/^http/, 'ws').replace(/\/$/, '');
const N = 50;
const arrivals = new Map(); // seq -> receive times
const sockets = Array.from({ length: N }, () => {
  const ws = new WebSocket(`${base}/ws?matchId=demo`);
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.type === 'ball') arrivals.set(m.seq, [...(arrivals.get(m.seq) || []), Date.now()]);
  });
  ws.on('error', (e) => console.log(e.message));
  return ws;
});

setTimeout(() => {
  const seqs = [...arrivals.keys()].sort((a, b) => a - b).slice(1, -1); // ignore partial edges
  const complete = seqs.filter((s) => arrivals.get(s).length === N).length;
  const spread = Math.max(0, ...seqs.map((s) => Math.max(...arrivals.get(s)) - Math.min(...arrivals.get(s))));
  console.log(`${complete}/${seqs.length} balls reached all ${N} clients; worst spread ${spread} ms`);
  sockets.forEach((s) => s.close());
  process.exit(seqs.length && complete === seqs.length ? 0 : 1);
}, 20_000);
