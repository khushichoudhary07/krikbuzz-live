import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBall, newInnings, pointsFor, bucketFor } from '../server/cricket.js';
import { isSafeLine } from '../server/ai.js';
import { ruleIntent, answerFrom, REFUSAL } from '../server/ask.js';
import { createLimiter } from '../server/app.js';

const dot = { runs: 0, extra: null, wicket: false };

test('wides and no-balls add a run but not a legal ball', () => {
  let s = newInnings(1);
  s = applyBall(s, { ...dot, extra: 'wide' }).state;
  s = applyBall(s, { ...dot, runs: 4, extra: 'noball' }).state;
  assert.equal(s.runs, 6);
  assert.equal(s.legal, 0);
});

test('an over completes after six legal balls', () => {
  let s = newInnings(1);
  let ball;
  for (let i = 0; i < 6; i++) ({ state: s, ball } = applyBall(s, { ...dot, runs: 1 }));
  assert.equal(ball.overComplete, true);
  assert.equal(ball.overRuns, 6);
  assert.equal(s.overRuns, 0);
});

test('buckets and points', () => {
  assert.deepEqual([5, 6, 10, 11].map(bucketFor), ['0-5', '6-10', '6-10', '11+']);
  assert.equal(pointsFor('6-10', '6-10'), 10);
  assert.equal(pointsFor('0-5', '6-10'), 3);
  assert.equal(pointsFor('0-5', '11+'), 0);
});

test('chat limit allows 5 per 10 seconds', () => {
  const allow = createLimiter(5, 10_000);
  for (let i = 0; i < 5; i++) assert.equal(allow('u', i), true);
  assert.equal(allow('u', 5), false);
  assert.equal(allow('u', 10_001), true);
});

test('AI commentary with a number in it is rejected', () => {
  assert.equal(isSafeLine('He now has 50!'), false);
  assert.equal(isSafeLine('What a strike!'), true);
});

test('ask refuses what the data cannot answer', () => {
  assert.equal(ruleIntent('who will win?'), null);
  assert.equal(answerFrom({ intent: 'nonsense' }, [{ innings: 1, score: 0, legalBalls: 0 }]), REFUSAL);
});

test('ask computes the top scorer from balls', () => {
  const balls = [
    { innings: 1, batter: 'Aarav', bowler: 'Tarun', runs: 4 },
    { innings: 1, batter: 'Kabir', bowler: 'Tarun', runs: 6 },
  ];
  assert.match(answerFrom(ruleIntent('who is the top scorer?'), balls), /Kabir with 6/);
});
