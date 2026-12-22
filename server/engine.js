// The live match: produces balls, stores them, scores predictions and runs the simulator.
import { Ball, Prediction } from './models.js';
import { MATCH_ID, MAX_OVERS, TEAMS, applyBall, bucketFor, isInningsOver, newInnings, oversText, pickOutcome, pointsFor, runRate } from './cricket.js';
import { aiCommentary, templateLine } from './ai.js';

export function createEngine({ broadcast, hasViewers }) {
  let seq = 0;
  let loop = 1;
  let state = newInnings(1);
  let target = null;
  let startedOver = 0; // highest over of this innings that has had any delivery
  let timer = null;
  let queue = Promise.resolve();

  // One job at a time. Stops the timer, /simulate and predictions from racing each other.
  const serial = (job) => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  function advanceInnings() {
    if (state.innings === 1) {
      target = state.runs + 1;
      state = newInnings(2);
    } else {
      loop += 1;
      target = null;
      state = newInnings(1);
    }
    startedOver = 0;
  }

  async function scoreOver(ball) {
    const actual = bucketFor(ball.overRuns);
    const filter = { matchId: MATCH_ID, loop: ball.loop, innings: ball.innings, over: ball.over };
    for (const predicted of ['0-5', '6-10', '11+']) {
      // Sets (never adds) points, so running this twice is harmless.
      await Prediction.updateMany({ ...filter, bucket: predicted }, { points: pointsFor(predicted, actual) });
    }
    broadcast({ type: 'scored', innings: ball.innings, over: ball.over, runs: ball.overRuns, bucket: actual });
  }

  // Rebuild in-memory state after a restart, so seq never goes backwards.
  async function restore() {
    const last = await Ball.findOne({ matchId: MATCH_ID }).sort({ seq: -1 }).lean();
    if (!last) return;
    seq = last.seq;
    loop = last.loop;
    const balls = await Ball.find({ matchId: MATCH_ID, loop }).sort({ seq: 1 }).lean();
    for (const b of balls) {
      if (b.innings !== state.innings) advanceInnings();
      state = applyBall(state, { runs: b.runs, extra: b.extraType, wicket: b.wicket }).state;
      startedOver = b.over;
    }
    const ended = isInningsOver(state, target);
    if (last.overComplete || ended) await scoreOver(last);
    if (ended) advanceInnings();
  }

  async function addCommentary(ball) {
    if (!hasViewers()) return; // save LLM quota when nobody is watching
    for (const { seq: n, text } of await aiCommentary(ball)) {
      await Ball.updateOne({ matchId: MATCH_ID, seq: n }, { commentary: text });
      broadcast({ type: 'commentary', seq: n, text });
    }
  }

  const nextBall = (outcome) => serial(async () => {
    const result = applyBall(state, outcome || pickOutcome());
    const ball = { ...result.ball, matchId: MATCH_ID, seq: seq + 1, loop };
    ball.commentary = templateLine(ball);
    await Ball.create(ball); // store first: never broadcast a ball we could lose
    seq = ball.seq;
    state = result.state;
    startedOver = ball.over;
    // Score travels with the ball, so 50 (or 50,000) phones don't each call the API after it.
    broadcast({ type: 'ball', ...ball, live: view() });

    const ended = isInningsOver(state, target);
    if (ball.overComplete || ended) await scoreOver(ball);
    if (ended) {
      advanceInnings();
      const keep = Number(process.env.KEEP_BALLS || 50000);
      await Ball.deleteMany({ matchId: MATCH_ID, seq: { $lte: seq - keep } });
    }
    addCommentary(ball).catch((e) => console.warn('commentary:', e.message)); // not awaited on purpose
    return ball;
  });

  // The over a fan may predict right now: the first one with no delivery yet.
  function nextOver() {
    if (startedOver < MAX_OVERS) return { innings: state.innings, over: startedOver + 1 };
    return state.innings === 1 ? { innings: 2, over: 1 } : null;
  }

  function view() {
    return {
      score: {
        innings: state.innings, battingTeam: TEAMS[state.innings - 1], runs: state.runs, wickets: state.wickets,
        overs: oversText(state.legal), legalBalls: state.legal, runRate: runRate(state.runs, state.legal),
        target, lastSeq: seq, matchNumber: loop,
      },
      nextOver: nextOver(),
    };
  }

  return {
    restore, nextBall, serial, nextOver, view,
    snapshot: () => ({ seq, loop, target, ...state }),
    start(ms) { timer = setInterval(() => nextBall().catch((e) => console.error(e)), ms); },
    async stop() { clearInterval(timer); await queue; },
  };
}
