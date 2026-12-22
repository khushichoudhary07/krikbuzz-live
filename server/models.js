import mongoose from 'mongoose';
const { Schema, model } = mongoose;

export const User = model('User', new Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan' },
}));

const ballSchema = new Schema({
  matchId: String, seq: Number, loop: Number, innings: Number, over: Number, ball: Number,
  batter: String, bowler: String, runs: Number, extras: Number, extraType: String,
  wicket: Boolean, legal: Boolean, overComplete: Boolean, overRuns: Number,
  score: Number, wickets: Number, legalBalls: Number,
  commentary: String,
}, { versionKey: false });
ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, loop: 1, seq: 1 });
export const Ball = model('Ball', ballSchema);

const predictionSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  matchId: String, loop: Number, innings: Number, over: Number,
  bucket: String,
  points: { type: Number, default: null }, // null until the over is scored
});
// The database, not application code, guarantees one prediction per fan per over.
predictionSchema.index({ userId: 1, matchId: 1, loop: 1, innings: 1, over: 1 }, { unique: true });
export const Prediction = model('Prediction', predictionSchema);

export const Chat = model('Chat', new Schema({
  matchId: String, userId: Schema.Types.ObjectId, name: String, text: String,
  at: { type: Date, default: Date.now },
}));

export const CommentaryCache = model('CommentaryCache', new Schema({
  key: { type: String, unique: true }, text: String,
}));

export const initIndexes = () =>
  Promise.all([User, Ball, Prediction, Chat, CommentaryCache].map((m) => m.init()));
