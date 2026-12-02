const mongoose = require('mongoose');

// A short-lived "someone is working on this member" marker (utils/memberLock.js). The key is the _id, which the database keeps
// unique from the start, so the rule needs no index to be built first.
const memberLockSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  owner: { type: String, required: true },
  until: { type: Date, required: true },
}, { versionKey: false });

memberLockSchema.index({ until: 1 }, { expireAfterSeconds: 60 }); // tidies up after a process that died

module.exports = mongoose.model('MemberLock', memberLockSchema);
