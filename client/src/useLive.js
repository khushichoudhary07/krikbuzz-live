import { useEffect, useRef, useState } from 'react';
import { api, load, save } from './api.js';

const KEEP = 60; // balls held in the browser

// Keeps the feed live. After any disconnect it reconnects with the last seq it saw.
export function useLive() {
  const [balls, setBalls] = useState(() => load('balls', []));
  const [chat, setChat] = useState([]);
  const [match, setMatch] = useState(() => load('match', null));
  const [status, setStatus] = useState('connecting');
  const [scoredAt, setScoredAt] = useState(0);
  const lastSeq = useRef(balls.at(-1)?.seq ?? 0);

  useEffect(() => {
    let socket, retry, stopped = false, delay = 500;

    const addBall = (ball) => {
      if (ball.seq <= lastSeq.current) return; // duplicate
      lastSeq.current = ball.seq;
      setBalls((list) => {
        const next = [...list, ball].slice(-KEEP);
        save('balls', next);
        return next;
      });
    };

    async function connect() {
      setStatus('connecting');
      try {
        const { matches } = await api('/matches');
        const latest = matches[0].score.lastSeq;
        // Very stale (or database reset): only fetch the recent part.
        if (lastSeq.current < latest - KEEP || lastSeq.current > latest) {
          lastSeq.current = Math.max(0, latest - KEEP);
          setBalls([]);
        }
        setMatch(matches[0]);
        save('match', matches[0]);
        const history = await api('/matches/demo/chat');
        setChat(history.messages);
      } catch { /* the socket below will retry */ }
      if (stopped) return;

      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${location.host}/ws?matchId=demo&since=${lastSeq.current}`);
      socket.onopen = () => { delay = 500; setStatus('live'); };
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ball') {
          addBall(msg);
          if (msg.live) setMatch((m) => { const next = { ...m, ...msg.live }; save('match', next); return next; });
        }
        if (msg.type === 'commentary') setBalls((l) => l.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.text } : b)));
        if (msg.type === 'chat') setChat((l) => (l.some((m) => m.id === msg.id) ? l : [...l, msg].slice(-50)));
        if (msg.type === 'scored') setScoredAt(Date.now());
      };
      socket.onclose = () => {
        if (stopped) return;
        setStatus('offline');
        retry = setTimeout(connect, delay + Math.random() * 500); // jitter: fans don't all return at once
        delay = Math.min(delay * 2, 10_000);
      };
    }

    connect();
    return () => { stopped = true; clearTimeout(retry); socket?.close(); };
  }, []);

  return { balls, chat, match, status, scoredAt };
}
