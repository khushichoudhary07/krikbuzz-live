// End-to-end contract test. Needs MongoDB: set TEST_MONGODB_URI (a throwaway database, it gets wiped).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';

const uri = process.env.TEST_MONGODB_URI;
const options = { mongoUri: uri, jwtSecret: 'test-secret', ballMs: 0, adminEmail: 'admin@test.in', adminPassword: 'admin-pass' };
let app, base, admin, fan;

async function start() {
  app = await createApp(options);
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
}
async function call(path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}
const bowl = () => call('/api/matches/demo/simulate', { token: admin, body: {} });
const M = '/api/matches/demo';

function listen(since) {
  const messages = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo${since === undefined ? '' : `&since=${since}`}`);
  ws.on('message', (d) => messages.push(JSON.parse(d)));
  return { ws, messages, balls: () => messages.filter((m) => m.type === 'ball'), open: new Promise((r) => ws.once('open', r)) };
}
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check(), 'timed out');
};

before(async () => {
  if (!uri) return;
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await start();
});
after(async () => { if (uri) await app.close(); });

const it = (name, fn) => test(name, { skip: !uri && 'TEST_MONGODB_URI not set' }, fn);

it('health, auth and roles', async () => {
  assert.deepEqual((await call('/api/health')).data, { status: 'ok' });
  const signup = await call('/api/auth/signup', { body: { email: 'f@test.in', password: 'secret1', name: 'Fan', role: 'admin' } });
  assert.equal(signup.data.user.role, 'fan');
  fan = signup.data.token;
  admin = (await call('/api/auth/login', { body: { email: 'admin@test.in', password: 'admin-pass' } })).data.token;
  assert.equal((await call('/api/auth/login', { body: { email: { $ne: null }, password: 'x' } })).status, 400);
  assert.equal((await call(`${M}/simulate`, { body: {} })).status, 401);
  assert.equal((await call(`${M}/simulate`, { token: fan, body: {} })).status, 403);
});

it('predictions lock, reject duplicates and get scored', async () => {
  const body = { innings: 1, over: 1, bucket: '6-10' };
  const both = await Promise.all([1, 2].map(() => call(`${M}/predictions`, { token: fan, body })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  await bowl();
  assert.equal((await call(`${M}/predictions`, { token: fan, body })).status, 409);
  let ball;
  do { ball = (await bowl()).data.ball; } while (!ball.overComplete);
  const board = (await call(`${M}/leaderboard`)).data.leaderboard;
  assert.equal(board.length, 1);
  assert.ok([0, 3, 10].includes(board[0].points));
});

it('replays missed balls in order, then goes live, with no gaps or duplicates', async () => {
  for (let i = 0; i < 20; i++) await bowl();
  const last = (await call(`${M}/balls?since=0`)).data.balls.at(-1).seq;
  const client = listen(3);
  await Promise.all([client.open, bowl(), bowl(), bowl()]); // balls arriving during replay
  await until(() => client.balls().at(-1)?.seq === last + 3);
  assert.deepEqual(client.balls().map((b) => b.seq), Array.from({ length: last }, (_, i) => i + 4));
  client.ws.close();
});

it('survives a restart without reusing seq', async () => {
  const before_ = (await call('/api/matches')).data.matches[0].score;
  await app.close();
  await start();
  assert.deepEqual((await call('/api/matches')).data.matches[0].score, before_);
  assert.equal((await bowl()).data.ball.seq, before_.lastSeq + 1);
});

it('chat moderation and rate limit', async () => {
  const say = (text) => call(`${M}/chat`, { token: fan, body: { text } });
  assert.equal((await say('you idiot')).status, 422);
  for (let i = 0; i < 4; i++) assert.equal((await say(`go team ${i}`)).status, 201);
  assert.equal((await say('one more')).status, 429);
});

it('ask answers from data and refuses the rest', async () => {
  const ask = (question) => call(`${M}/ask`, { token: fan, body: { question } });
  assert.match((await ask("what's the score?")).data.answer, /after \d+\.\d overs/);
  assert.match((await ask('who will win?')).data.answer, /can't answer/);
});

it('a full match rolls into the next one', async () => {
  let ball;
  do { ball = (await bowl()).data.ball; } while (ball.loop === 1);
  assert.equal(ball.innings, 1);
  assert.equal(ball.legalBalls <= 1, true);
});
