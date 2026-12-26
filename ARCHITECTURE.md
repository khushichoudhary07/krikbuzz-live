# Architecture

## Diagram
```mermaid
flowchart LR
  Sim[Ball simulator - engine.js] --> DB[(MongoDB)]
  Sim --> Hub[WebSocket hub - hub.js]
  Hub --> Web[React client]
  Web -->|REST| API[Express API - app.js]
  API --> DB
  API --> Sim
  API --> LLM[Groq LLM]
  Sim --> LLM
```

## Data model
| Collection | Main fields | Index |
|---|---|---|
| users | email, name, passwordHash, role | unique email |
| balls | matchId, seq, loop, innings, over, ball, batter, bowler, runs, wicket, commentary | unique matchId + seq |
| predictions | userId, matchId, loop, innings, over, bucket, points | unique userId + matchId + loop + innings + over |
| chats | matchId, userId, name, text, at | default |
| commentarycaches | key, text | unique key |

## Key decisions and trade-offs
- **Store, then broadcast:** a ball is never sent unless it is saved.
- **Replay:** live messages are buffered while old balls are read, so there are no gaps or duplicates.
- **One queue:** balls and predictions run one at a time, so a late prediction cannot slip in.
- **Commentary:** lines are generated once per kind of ball and reused, to fit the free LLM quota. They are not written fresh for each ball.
- **Ask:** the LLM only picks the question type. Code calculates every number.
- **One server:** simple, but rate limits are in memory and it will not scale out without Redis pub/sub.