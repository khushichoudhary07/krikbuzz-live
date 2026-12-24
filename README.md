# Krikbuzz Live

A live cricket match centre: ball-by-ball feed, predictions, leaderboard, fan chat and "Ask the match".

Stack: React (Vite), Express, `ws`, MongoDB (Mongoose), any OpenAI-compatible LLM.

## Run locally
    npm install
    cp .env.example .env      # fill in the values
    npm run build
    npm start                 # http://localhost:3000

For UI development run `npm run dev` and `npm run dev:client` in two terminals.

## Test
    npm test                                             # unit tests
    TEST_MONGODB_URI=mongodb://.../kbtest npm test       # plus API tests (this database is WIPED)
    npm run load -- https://your-app.example.com         # 50 WebSocket clients

## Deploy
1. MongoDB Atlas: create a free cluster and a database user, allow access from 0.0.0.0/0, copy the connection string and add `/krikbuzz` as the database name.
2. LLM key: Groq (`https://api.groq.com/openai/v1`) or Gemini (`https://generativelanguage.googleapis.com/v1beta/openai`). Copy a current model ID and check its daily limit in the provider's console.
3. Render: New > Web Service from the GitHub repo. Build: `npm install && npm run build`. Start: `npm start`.
4. Set the variables from `.env.example` (not PORT; Render sets it). Use a long random JWT_SECRET and a strong ADMIN_PASSWORD.
5. Free Render services sleep after 15 minutes without traffic and take about a minute to wake. Point an uptime monitor at `/api/health` every 10 minutes.

## API notes
- `over` is 1-based. Only the next over with no delivery yet accepts predictions; `GET /api/matches` returns it as `nextOver`.
- WebSocket without `since` gets live messages only. Message types: `ball`, `commentary`, `chat`, `scored`.
- `seq` keeps rising when the demo match restarts.
- Admin is created from ADMIN_EMAIL and ADMIN_PASSWORD. Signup always creates a fan.

## Known limits
- One server instance; rate limits are held in memory.
- AI commentary: the model writes a set of lines once per kind of ball, and names are filled in from the ball data. Until a set exists, or if the model is unavailable, a template line is used.
- If the LLM is unavailable, chat moderation falls back to a word list.
- Only the latest 50,000 balls are kept.
- Redis scaling and innings summaries are not built. Offline scorecard (PWA) is.

## Use of AI
The code was written with Claude (AI).
