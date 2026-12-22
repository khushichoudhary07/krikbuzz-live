import { createApp } from './app.js';

const { MONGODB_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, BALL_MS = '2500', PORT = '3000' } = process.env;

const app = await createApp({
  mongoUri: MONGODB_URI,
  jwtSecret: JWT_SECRET,
  adminEmail: ADMIN_EMAIL,
  adminPassword: ADMIN_PASSWORD,
  ballMs: Number(BALL_MS),
});
app.server.listen(Number(PORT), () => console.log(`Krikbuzz Live on :${PORT}`));
