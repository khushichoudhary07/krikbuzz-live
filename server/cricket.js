// Pure cricket rules. No database or network here, so it is easy to unit test.

export const MATCH_ID = 'demo';
export const TEAMS = ['Jalandhar Jets', 'Bathinda Blazers'];
export const SQUADS = [
  ['Aarav', 'Vivaan', 'Kabir', 'Ishaan', 'Rohan', 'Arjun', 'Dev', 'Yuvraj', 'Harsh', 'Manav', 'Nikhil'],
  ['Simran', 'Gurpreet', 'Aditya', 'Karan', 'Rahul', 'Sahil', 'Tarun', 'Mohit', 'Varun', 'Ankit', 'Pranav'],
];
export const MAX_OVERS = 20;

const OUTCOMES = [
  // [weight, batter runs, extra type, is wicket]
  [34, 0], [32, 1], [9, 2], [1, 3], [11, 4], [5, 6],
  [3, 0, 'wide'], [1, 0, 'noball'], [4, 0, null, true],
];

export function pickOutcome(random = Math.random) {
  let r = random() * OUTCOMES.reduce((sum, o) => sum + o[0], 0);
  for (const [weight, runs, extra = null, wicket = false] of OUTCOMES) {
    r -= weight;
    if (r < 0) return { runs, extra, wicket };
  }
  return { runs: 0, extra: null, wicket: false };
}

export function newInnings(number) {
  return {
    innings: number, runs: 0, wickets: 0, legal: 0,
    striker: 0, nonStriker: 1, nextBatter: 2, overRuns: 0,
  };
}

export const isInningsOver = (s, target) =>
  s.wickets >= 10 || s.legal >= MAX_OVERS * 6 || (target != null && s.runs >= target);

// Returns the new innings state and the ball record. Does not mutate the input.
export function applyBall(state, outcome) {
  const s = { ...state };
  const battingTeam = s.innings - 1;
  const squad = SQUADS[battingTeam];
  const bowlers = SQUADS[1 - battingTeam].slice(6); // five bowlers
  const over = Math.floor(s.legal / 6) + 1; // 1-based
  const legal = !outcome.extra;
  if (s.legal % 6 === 0 && legal) s.overStarted = true;

  const extras = outcome.extra ? 1 : 0;
  const total = outcome.runs + extras;
  const ball = {
    innings: s.innings,
    over,
    ball: (s.legal % 6) + 1,
    batter: squad[s.striker],
    bowler: bowlers[(over - 1) % bowlers.length],
    runs: outcome.runs,
    extras,
    extraType: outcome.extra,
    wicket: outcome.wicket,
    legal,
  };

  s.runs += total;
  s.overRuns += total;
  if (legal) s.legal += 1;

  if (outcome.wicket) {
    s.wickets += 1;
    s.striker = Math.min(s.nextBatter, squad.length - 1);
    s.nextBatter += 1;
  } else if (outcome.runs % 2 === 1) {
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  }

  ball.overComplete = legal && s.legal % 6 === 0;
  ball.overRuns = s.overRuns;
  if (ball.overComplete) {
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    s.overRuns = 0;
  }

  Object.assign(ball, { score: s.runs, wickets: s.wickets, legalBalls: s.legal });
  delete s.overStarted;
  return { state: s, ball };
}

export const oversText = (legal) => `${Math.floor(legal / 6)}.${legal % 6}`;
export const runRate = (runs, legal) => (legal ? Number(((runs * 6) / legal).toFixed(2)) : 0);

export function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}
export const BUCKETS = ['0-5', '6-10', '11+'];

// 10 for the exact bucket, 3 for the neighbouring one, otherwise 0.
export function pointsFor(predicted, actual) {
  const gap = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
}
