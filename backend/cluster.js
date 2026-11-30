// Runs several copies of the server so more than one processor core is used (CLUSTER_WORKERS in server.js).
//
// - The first worker starts alone: it runs the database migrations and the daily schedulers. The others start once it is
//   listening and run neither, so a reminder is never sent twice.
// - A worker that dies is replaced (the replacement of the first worker takes the schedulers). Dying over and over stops the
//   whole server, so the host notices and restarts it.
// - Stop signals are passed on, and each worker finishes the requests it has before leaving.
const cluster = require('cluster');
const os = require('os');
const { createCounters, serve } = require('./utils/clusterRateStore');

const MAX_DEATHS_PER_MINUTE = 5;

/** CLUSTER_WORKERS: a number, or "auto" for one per core. Unset, 0 or 1 means a single process, as before. */
const workerCount = (value = process.env.CLUSTER_WORKERS) => {
  const text = String(value || '').trim().toLowerCase();
  const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
  const n = text === 'auto' ? cores : Number.parseInt(text, 10);
  return Number.isInteger(n) && n > 1 ? Math.min(n, 32) : 1;
};

const startPrimary = (count) => {
  // Hand connections out in turn (the default everywhere but Windows).
  cluster.schedulingPolicy = cluster.SCHED_RR;
  const counters = createCounters();
  setInterval(() => counters.sweep(), 60000).unref();
  let stopping = false;
  let ready = false; // the first worker has listened at least once
  let deaths = [];
  const leaders = new Set();

  const fork = (leader) => {
    const worker = cluster.fork({ CLUSTER_LEADER: leader ? '1' : '0' });
    if (leader) leaders.add(worker.id);
    serve(worker, counters);
    return worker;
  };

  const stop = (code) => {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    for (const w of Object.values(cluster.workers)) { if (w.isConnected()) w.send({ channel: 'shutdown' }, () => {}); }
    setTimeout(() => process.exit(code), 12000).unref();
    if (!Object.keys(cluster.workers).length) process.exit(code);
  };

  cluster.on('listening', (worker) => {
    if (!ready && leaders.has(worker.id)) {
      ready = true;
      for (let i = 1; i < count; i += 1) fork(false);
    }
  });

  cluster.on('exit', (worker, code, signal) => {
    const wasLeader = leaders.delete(worker.id);
    if (stopping) { if (!Object.keys(cluster.workers).length) process.exit(process.exitCode || 0); return; }
    console.error(`worker ${worker.process.pid} stopped (${signal || code})`);
    // Failing before ever listening (bad settings, no database) will not fix itself: stop, as a single process would.
    if (!ready) { stop(1); return; }
    const now = Date.now();
    deaths = [...deaths.filter((t) => now - t < 60000), now];
    if (deaths.length > MAX_DEATHS_PER_MINUTE) { console.error('workers keep stopping: shutting down'); stop(1); return; }
    fork(wasLeader);
  });

  process.on('SIGTERM', () => stop(0));
  process.on('SIGINT', () => stop(0));
  console.log(`Starting ${count} server processes`);
  fork(true);
};

module.exports = { workerCount, startPrimary };
