// HTTP API.
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { Ball, Chat, Prediction, User, initIndexes } from './models.js';
import { BUCKETS, MATCH_ID, TEAMS } from './cricket.js';
import { createEngine } from './engine.js';
import { createHub } from './hub.js';
import { isAbusive } from './ai.js';
import { askMatch } from './ask.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// Sliding window: at most `limit` actions per `ms` for one key.
export function createLimiter(limit, ms) {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const recent = (hits.get(key) || []).filter((t) => now - t < ms);
    const ok = recent.length < limit;
    if (ok) recent.push(now);
    hits.set(key, recent);
    return ok;
  };
}

export async function createApp({ mongoUri, jwtSecret, ballMs = 2500, adminEmail, adminPassword }) {
  if (!mongoUri || !jwtSecret) throw new Error('MONGODB_URI and JWT_SECRET are required');
  await mongoose.connect(mongoUri);
  await initIndexes();

  // The only way to become admin: server environment variables.
  if (adminEmail && adminPassword) {
    await User.updateOne(
      { email: adminEmail.toLowerCase() },
      { $set: { role: 'admin', passwordHash: await bcrypt.hash(adminPassword, 10) }, $setOnInsert: { name: 'Admin' } },
      { upsert: true },
    );
  }

  const app = express();
  const server = http.createServer(app);
  const hub = createHub(server);
  const engine = createEngine({ broadcast: (m) => hub.broadcast(m), hasViewers: () => hub.size() > 0 });
  await engine.restore();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  const session = (user) => ({
    token: jwt.sign({ sub: String(user._id) }, jwtSecret, { expiresIn: '7d' }),
    user: { id: String(user._id), email: user.email, name: user.name, role: user.role },
  });

  async function auth(req, res, next) {
    try {
      const token = (req.headers.authorization || '').replace(/^Bearer /, '');
      const { sub } = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      req.user = await User.findById(sub).lean(); // role is read from the database, not the token
      if (!req.user) throw new Error('gone');
      next();
    } catch {
      next(fail(401, 'Please log in'));
    }
  }
  const adminOnly = (req, res, next) => next(req.user.role === 'admin' ? undefined : fail(403, 'Admins only'));
  const demoOnly = (req, res, next) => next(req.params.id === MATCH_ID ? undefined : fail(404, 'Match not found'));

  const isText = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.length <= max;

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  app.post('/api/auth/signup', async (req, res) => {
    const { email, password, name } = req.body || {};
    if (!isText(email, 3, 100) || !/^\S+@\S+\.\S+$/.test(email)) throw fail(400, 'Enter a valid email');
    if (!isText(password, 6, 72)) throw fail(400, 'Password must be 6 to 72 characters');
    if (!isText(name, 1, 40)) throw fail(400, 'Enter your name');
    try {
      const user = await User.create({ email, name, passwordHash: await bcrypt.hash(password, 10) });
      res.status(201).json(session(user));
    } catch (err) {
      if (err.code === 11000) throw fail(409, 'That email is already registered');
      throw err;
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body || {};
    if (!isText(email, 3, 100) || !isText(password, 1, 72)) throw fail(400, 'Email and password are required');
    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) throw fail(401, 'Wrong email or password');
    res.json(session(user));
  });

  app.get('/api/matches', (req, res) => res.json({
    matches: [{ id: MATCH_ID, status: 'live', teams: TEAMS, ...engine.view() }],
  }));

  app.get('/api/matches/:id/balls', demoOnly, async (req, res) => {
    const since = Number(req.query.since ?? 0);
    if (!Number.isFinite(since)) throw fail(400, 'since must be a number');
    const balls = await Ball.find({ matchId: MATCH_ID, seq: { $gt: since } }, { _id: 0 }).sort({ seq: 1 }).lean();
    res.json({ balls });
  });

  app.post('/api/matches/:id/predictions', demoOnly, auth, async (req, res) => {
    const { innings, over, bucket } = req.body || {};
    if (!Number.isInteger(innings) || !Number.isInteger(over) || !BUCKETS.includes(bucket)) {
      throw fail(400, 'Send innings, over and a bucket of 0-5, 6-10 or 11+');
    }
    // Runs in the same queue as balls, so an over cannot start between the check and the save.
    const prediction = await engine.serial(async () => {
      const open = engine.nextOver();
      if (!open || open.innings !== innings || open.over !== over) {
        throw fail(409, open ? `Only innings ${open.innings}, over ${open.over} is open` : 'Predictions are closed');
      }
      try {
        return await Prediction.create({ userId: req.user._id, matchId: MATCH_ID, loop: engine.snapshot().loop, innings, over, bucket });
      } catch (err) {
        if (err.code === 11000) throw fail(409, 'You already predicted this over');
        throw err;
      }
    });
    res.status(201).json({ prediction: { innings, over, bucket, id: String(prediction._id) } });
  });

  app.get('/api/matches/:id/leaderboard', demoOnly, async (req, res) => {
    const rows = await Prediction.aggregate([
      { $match: { matchId: MATCH_ID, points: { $ne: null } } },
      { $group: { _id: '$userId', points: { $sum: '$points' }, predictions: { $sum: 1 } } },
      { $sort: { points: -1, predictions: 1, _id: 1 } },
      { $limit: 20 },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
    ]);
    res.json({
      leaderboard: rows.map((r, i) => ({ rank: i + 1, userId: String(r._id), name: r.user[0]?.name ?? 'Fan', points: r.points, predictions: r.predictions })),
    });
  });

  const chatLimit = createLimiter(5, 10_000);
  const askLimit = createLimiter(5, 10_000);

  app.get('/api/matches/:id/chat', demoOnly, async (req, res) => {
    const messages = await Chat.find({ matchId: MATCH_ID }).sort({ at: -1 }).limit(50).lean();
    res.json({ messages: messages.reverse().map((m) => ({ id: String(m._id), name: m.name, text: m.text, at: m.at })) });
  });

  app.post('/api/matches/:id/chat', demoOnly, auth, async (req, res) => {
    const { text } = req.body || {};
    if (!isText(text, 1, 280)) throw fail(400, 'Messages must be 1 to 280 characters');
    if (!chatLimit(String(req.user._id))) throw fail(429, 'Slow down: 5 messages per 10 seconds');
    if (await isAbusive(text)) throw fail(422, 'That message was blocked by moderation');
    const saved = await Chat.create({ matchId: MATCH_ID, userId: req.user._id, name: req.user.name, text: text.trim() });
    const message = { id: String(saved._id), name: saved.name, text: saved.text, at: saved.at };
    hub.broadcast({ type: 'chat', ...message });
    res.status(201).json({ message });
  });

  app.post('/api/matches/:id/ask', demoOnly, auth, async (req, res) => {
    const { question } = req.body || {};
    if (!isText(question, 2, 200)) throw fail(400, 'Ask a question of up to 200 characters');
    if (!askLimit(String(req.user._id))) throw fail(429, 'Too many questions, wait a few seconds');
    const balls = await Ball.find({ matchId: MATCH_ID, loop: engine.snapshot().loop }).sort({ seq: 1 }).lean();
    res.json({ answer: await askMatch(question, balls) });
  });

  app.post('/api/matches/:id/simulate', demoOnly, auth, adminOnly, async (req, res) => {
    res.json({ ball: await engine.nextBall() });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  const dist = path.resolve(import.meta.dirname, '../client/dist');
  app.use(express.static(dist));
  app.get(/.*/, (req, res) => res.sendFile(path.join(dist, 'index.html'), (err) => err && res.status(404).end()));

  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message });
  });

  if (ballMs > 0) engine.start(ballMs);

  return {
    server, engine,
    async close() {
      await engine.stop();
      hub.close();
      await new Promise((r) => server.close(r));
      await mongoose.disconnect();
    },
  };
}
