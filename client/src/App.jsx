import { useEffect, useState } from 'react';
import { api, load, save } from './api.js';
import { useLive } from './useLive.js';

const TABS = ['Live', 'Predict', 'Chat', 'Ask'];

export default function App() {
  const live = useLive();
  const [tab, setTab] = useState('Live');
  const [auth, setAuth] = useState(() => load('auth', null));
  const signIn = (value) => { setAuth(value); save('auth', value); };
  // An expired token logs the user out instead of failing forever.
  const call = async (path, body) => {
    try { return await api(path, { token: auth?.token, body }); }
    catch (err) { if (err.status === 401) signIn(null); throw err; }
  };

  return (
    <div className="app">
      <header>
        <h1>Krikbuzz Live</h1>
        <span className={`status ${live.status}`} role="status">{live.status}</span>
        {auth && <button className="link" onClick={() => signIn(null)}>Log out</button>}
      </header>

      <Scoreboard match={live.match} balls={live.balls} />

      <nav aria-label="Sections">
        {TABS.map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>

      <main>
        {tab === 'Live' && <Feed balls={live.balls} />}
        {tab === 'Predict' && (
          <>
            {auth ? <Predict match={live.match} call={call} /> : <AuthForm onAuth={signIn} />}
            <Leaderboard scoredAt={live.scoredAt} me={auth?.user.id} />
          </>
        )}
        {tab === 'Chat' && <ChatRoom messages={live.chat} auth={auth} call={call} onAuth={signIn} />}
        {tab === 'Ask' && (auth ? <Ask call={call} /> : <AuthForm onAuth={signIn} />)}
      </main>
    </div>
  );
}

// Colour and label for one delivery, used by the scoreboard and the feed.
const kind = (b) => (b.wicket ? 'wicket' : b.runs === 6 ? 'six' : b.runs === 4 ? 'four' : '');
const label = (b) => (b.wicket ? 'W' : b.extraType === 'wide' ? 'Wd' : b.extraType === 'noball' ? `Nb${b.runs || ''}` : b.runs);

function Scoreboard({ match, balls }) {
  if (!match) return <section className="score"><p>Loading the match…</p></section>;
  const s = match.score;
  const last = balls.at(-1);
  const over = last && last.innings === s.innings
    ? balls.filter((b) => b.innings === last.innings && b.over === last.over)
    : [];
  const waiting = Math.max(0, 6 - over.filter((b) => b.legal).length);
  return (
    <section className="score" aria-label="Scoreboard">
      <p className="teams">{match.teams.join(' vs ')} · Innings {s.innings}</p>
      <p className="total"><span>{s.battingTeam}</span> <strong>{s.runs}/{s.wickets}</strong> <span>({s.overs})</span></p>
      <p>
        {s.target ? `Need ${Math.max(0, s.target - s.runs)} from ${120 - s.legalBalls} balls · ` : ''}
        Run rate {s.runRate}
      </p>
      <div className="this-over">
        <span>This over</span>
        {over.map((b) => <span key={b.seq} className={`chip ${kind(b)}`}>{label(b)}</span>)}
        {Array.from({ length: waiting }, (_, i) => <span key={i} className="chip empty" aria-hidden="true" />)}
      </div>
    </section>
  );
}

function Feed({ balls }) {
  if (!balls.length) return <p className="empty">Waiting for the next ball…</p>;
  return (
    <ol className="feed" aria-live="polite" aria-relevant="additions">
      {[...balls].reverse().map((b) => (
        <li key={b.seq} className={kind(b)}>
          <span className="over">{b.over - 1}.{b.ball}</span>
          <span className={`chip ${kind(b)}`}>{label(b)}</span>
          <span>{b.commentary}</span>
        </li>
      ))}
    </ol>
  );
}

function AuthForm({ onAuth }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = Object.fromEntries(new FormData(event.target));
      onAuth(await api(`/auth/${signup ? 'signup' : 'login'}`, { body }));
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="card">
      <h2>{signup ? 'Create an account' : 'Log in to join in'}</h2>
      {signup && <label>Name<input name="name" required maxLength={40} autoComplete="name" /></label>}
      <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      <label>Password<input name="password" type="password" required minLength={6} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Please wait…' : signup ? 'Sign up' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => setSignup(!signup)}>
        {signup ? 'I already have an account' : 'New here? Sign up'}
      </button>
    </form>
  );
}

function Predict({ match, call }) {
  const [note, setNote] = useState('');
  const open = match?.nextOver;
  if (!open) return <p className="empty">Predictions are closed for now.</p>;

  async function predict(bucket) {
    try {
      await call('/matches/demo/predictions', { innings: open.innings, over: open.over, bucket });
      setNote(`Saved: ${bucket} runs for innings ${open.innings}, over ${open.over}.`);
    } catch (err) { setNote(err.message); }
  }

  return (
    <section className="card">
      <h2>Runs in over {open.over} (innings {open.innings})?</h2>
      <div className="row">
        {['0-5', '6-10', '11+'].map((b) => <button key={b} onClick={() => predict(b)}>{b}</button>)}
      </div>
      <p role="status">{note}</p>
    </section>
  );
}

function Leaderboard({ scoredAt, me }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/matches/demo/leaderboard')
      .then((d) => { setRows(d.leaderboard); setError(''); })
      .catch((e) => setError(e.message));
  }, [scoredAt]);

  return (
    <section className="card">
      <h2>Leaderboard</h2>
      {error && <p role="alert" className="error">{error}</p>}
      {!rows ? !error && <p>Loading…</p> : !rows.length ? <p className="empty">No scored predictions yet.</p> : (
        <table>
          <thead><tr><th>#</th><th>Fan</th><th>Points</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.userId} className={r.userId === me ? 'me' : ''}><td>{r.rank}</td><td>{r.name}</td><td>{r.points}</td></tr>)}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ChatRoom({ messages, auth, call, onAuth }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function send(event) {
    event.preventDefault();
    if (!text.trim()) return;
    try {
      await call('/matches/demo/chat', { text });
      setText('');
      setError('');
    } catch (err) { setError(err.message); }
  }

  return (
    <section>
      {!messages.length && <p className="empty">No messages yet. Say something.</p>}
      <ul className="chat" aria-live="polite">
        {messages.map((m) => <li key={m.id}><strong>{m.name}</strong> {m.text}</li>)}
      </ul>
      {auth ? (
        <form onSubmit={send} className="row">
          <input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} maxLength={280} placeholder="Cheer your team" />
          <button>Send</button>
        </form>
      ) : <AuthForm onAuth={onAuth} />}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}

function Ask({ call }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);

  async function ask(event) {
    event.preventDefault();
    setBusy(true);
    try { setAnswer((await call('/matches/demo/ask', { question })).answer); }
    catch (err) { setAnswer(err.message); }
    setBusy(false);
  }

  return (
    <section className="card">
      <h2>Ask the match</h2>
      <form onSubmit={ask} className="row">
        <input aria-label="Your question" value={question} onChange={(e) => setQuestion(e.target.value)} required minLength={2} maxLength={200} placeholder="Who is the top scorer?" />
        <button disabled={busy}>{busy ? '…' : 'Ask'}</button>
      </form>
      <p role="status">{answer}</p>
    </section>
  );
}
