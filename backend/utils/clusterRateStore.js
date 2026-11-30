// Rate-limit counters shared by every server process.
//
// By default each process counts on its own, so with 4 processes the sign-in limit of 10 would quietly become 40. Instead the
// supervising process (cluster.js) holds one set of counters and the workers ask it.
const cluster = require('cluster');

const CHANNEL = 'ratelimit';

/** The counters themselves. Lives in the supervising process. */
const createCounters = (now = Date.now) => {
  const hits = new Map(); // key -> { totalHits, resetAt }
  const live = (key) => {
    const row = hits.get(key);
    if (row && row.resetAt > now()) return row;
    hits.delete(key);
    return null;
  };
  return {
    increment(key, windowMs) {
      const row = live(key) || { totalHits: 0, resetAt: now() + windowMs };
      row.totalHits += 1;
      hits.set(key, row);
      return { totalHits: row.totalHits, resetAt: row.resetAt };
    },
    decrement(key) { const row = live(key); if (row && row.totalHits > 0) row.totalHits -= 1; },
    resetKey(key) { hits.delete(key); },
    sweep() { for (const key of hits.keys()) live(key); },
    size: () => hits.size,
  };
};

/** In the supervising process: answer a worker's counting requests. */
const serve = (worker, counters) => {
  worker.on('message', (m) => {
    if (!m || m.channel !== CHANNEL) return;
    const result = counters[m.op](m.key, m.windowMs);
    if (m.id !== undefined && worker.isConnected()) worker.send({ channel: CHANNEL, id: m.id, result }, () => {});
  });
};

const waiting = new Map();
let nextId = 0;
let listening = false;
const listen = () => {
  if (listening) return;
  listening = true;
  process.on('message', (m) => {
    if (!m || m.channel !== CHANNEL) return;
    const done = waiting.get(m.id);
    if (done) { waiting.delete(m.id); done(m.result); }
  });
};

/** In a worker: an express-rate-limit store backed by the supervisor. Each limiter needs its own `name`. */
class ClusterStore {
  constructor(name, channel = process) {
    this.prefix = `${name}:`;
    this.channel = channel;
    this.localKeys = false;
    this.windowMs = 60000;
  }

  init(options) { this.windowMs = options.windowMs; listen(); }

  increment(key) {
    return new Promise((resolve, reject) => {
      nextId += 1;
      const id = nextId;
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('rate limit counter did not answer')); }, 2000);
      waiting.set(id, ({ totalHits, resetAt }) => { clearTimeout(timer); resolve({ totalHits, resetTime: new Date(resetAt) }); });
      this.channel.send({ channel: CHANNEL, id, op: 'increment', key: this.prefix + key, windowMs: this.windowMs });
    });
  }

  async decrement(key) { this.channel.send({ channel: CHANNEL, op: 'decrement', key: this.prefix + key }); }

  async resetKey(key) { this.channel.send({ channel: CHANNEL, op: 'resetKey', key: this.prefix + key }); }
}

/** Options to add to a limiter: the shared store inside a cluster, nothing (the built-in one) otherwise. */
const sharedStore = (name) => (cluster.isWorker ? { store: new ClusterStore(name) } : {});

module.exports = { createCounters, serve, ClusterStore, sharedStore };
