// Runs in a worker thread (see passwords.js): does the slow bcrypt work so the thread answering requests does not have to.
const { parentPort } = require('worker_threads');
const bcrypt = require('bcryptjs');

parentPort.on('message', ({ op, args }) => {
  try {
    const result = op === 'hash' ? bcrypt.hashSync(...args) : bcrypt.compareSync(...args);
    parentPort.postMessage({ result });
  } catch (err) {
    parentPort.postMessage({ error: err.message });
  }
});
