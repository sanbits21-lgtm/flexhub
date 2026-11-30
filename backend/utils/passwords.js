// Password hashing and checking, run in a few worker threads.
//
// bcrypt is slow on purpose (about 70 ms of processor time per password here, in pure JavaScript). Done on the main thread it
// competes with every other request, and sign-ins could not use a second core. The hashes are ordinary bcrypt, unchanged.
// PASSWORD_THREADS sets how many threads (0 = do the work on the main thread).
const os = require('os');
const path = require('path');
const cluster = require('cluster');
const { Worker } = require('worker_threads');
const bcrypt = require('bcryptjs');

const ROUNDS = 10;
const cpus = () => (os.availableParallelism ? os.availableParallelism() : os.cpus().length);

const threadCount = () => {
  const set = Number.parseInt(process.env.PASSWORD_THREADS, 10);
  if (Number.isInteger(set) && set >= 0) return Math.min(set, 16);
  // With several server processes each needs only one thread of its own; a single process may use the spare cores.
  return cluster.isWorker ? 1 : Math.min(4, Math.max(1, cpus() - 1));
};

const idle = [];
const queue = [];
let running = 0; // threads alive
let broken = false; // threads cannot be started here: fall back to the main thread rather than refuse sign-ins

const inline = (op, args) => (op === 'hash' ? bcrypt.hash(...args) : bcrypt.compare(...args));
const runInline = (job) => inline(job.op, job.args).then(job.resolve, job.reject);

const dispatch = () => {
  while (queue.length) {
    let thread = idle.pop();
    if (!thread && !broken && running < threadCount()) thread = start();
    if (!thread) {
      if (broken || threadCount() === 0) { runInline(queue.shift()); continue; }
      return; // every thread is busy: the job waits its turn
    }
    thread.job = queue.shift();
    thread.worker.ref(); // a script that is waiting for a hash must not exit under it
    thread.worker.postMessage({ op: thread.job.op, args: thread.job.args });
  }
};

function start() {
  let worker;
  try { worker = new Worker(path.join(__dirname, 'passwordWorker.js')); } catch (err) {
    broken = true;
    console.error('password threads unavailable, hashing on the main thread:', err.message);
    return null;
  }
  const thread = { worker, job: null, answered: false };
  running += 1;
  worker.on('message', ({ result, error }) => {
    const { job } = thread;
    thread.job = null;
    thread.answered = true;
    worker.unref();
    idle.push(thread);
    if (error) job.reject(new Error(error)); else job.resolve(result);
    dispatch();
  });
  const gone = (err) => {
    if (thread.dead) return;
    thread.dead = true;
    running -= 1;
    const at = idle.indexOf(thread);
    if (at !== -1) idle.splice(at, 1);
    // A thread that died before ever answering means threads do not work here: do not keep starting them.
    if (!thread.answered) broken = true;
    if (err) console.error('password thread failed:', err.message);
    if (thread.job) { runInline(thread.job); thread.job = null; }
    dispatch();
  };
  worker.on('error', gone);
  worker.on('exit', () => gone());
  return thread;
}

const submit = (op, args) => new Promise((resolve, reject) => {
  queue.push({ op, args, resolve, reject });
  dispatch();
});

// Anything that is not two strings keeps bcrypt's own behaviour (it rejects), without bothering a thread.
const compare = (entered, hashed) => (typeof entered === 'string' && typeof hashed === 'string' ? submit('compare', [entered, hashed]) : bcrypt.compare(entered, hashed));
const hash = (plain) => (typeof plain === 'string' ? submit('hash', [plain, ROUNDS]) : bcrypt.hash(plain, ROUNDS));

module.exports = { compare, hash, threadCount };
