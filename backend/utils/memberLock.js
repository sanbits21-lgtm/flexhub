// One thing at a time for one member. "Is this person already checked in? No: check them in" is two steps, and two requests arriving
// together both got "no". The lock lives in the database so it also holds across several server processes (cluster.js).
const crypto = require('crypto');
const MemberLock = require('../models/MemberLock');

const HOLD_MS = 10000; // a lock left behind by a process that died is taken over after this
const WAIT_MS = 5000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const acquire = async (key) => {
  const owner = crypto.randomBytes(8).toString('hex');
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    try {
      // Matches only a lock that has expired; otherwise tries to create one, which fails while somebody holds it.
      await MemberLock.updateOne({ _id: key, until: { $lt: new Date() } }, { $set: { owner, until: new Date(Date.now() + HOLD_MS) } }, { upsert: true });
      return owner;
    } catch (err) {
      if (err.code !== 11000) throw err;
      await pause(15 + Math.random() * 35);
    }
  }
  return null;
};

/** Runs `work` while nobody else is running it for the same `key`. Others wait their turn. */
const withMemberLock = async (key, work) => {
  const owner = await acquire(String(key));
  if (!owner) {
    const err = new Error('Another change for this member is still being saved. Please try again.');
    err.status = 409;
    throw err;
  }
  try {
    return await work();
  } finally {
    await MemberLock.deleteOne({ _id: String(key), owner }).catch(() => {});
  }
};

module.exports = { withMemberLock };
