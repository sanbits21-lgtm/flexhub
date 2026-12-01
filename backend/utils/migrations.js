const Member = require('../models/Member');
const MembershipPlan = require('../models/MembershipPlan');
const Attendance = require('../models/Attendance');
const Booking = require('../models/Booking');

// Indexes that a wider one now covers (old name, then the one that replaces it). Keeping them would slow every write for nothing.
const SUPERSEDED = [
  [Attendance, 'tenantId_1_branchId_1_checkInAt_-1', 'tenantId_1_branchId_1_checkInAt_-1_memberId_1'],
  [Booking, 'tenantId_1_branchId_1', 'tenantId_1_branchId_1_bookedAt_-1_status_1'],
  [Booking, 'tenantId_1_bookedAt_-1', 'tenantId_1_bookedAt_-1_status_1'],
];

const dropSuperseded = async () => {
  for (const Model of [Attendance, Booking]) {
    try {
      await Model.createIndexes();
    } catch (err) {
      // The one that can be refused by existing data is "one active booking per member per class".
      console.error(`Migration: an index on ${Model.collection.collectionName} could not be built: ${err.message}`);
      if (err.code === 11000) console.error('Some members are booked twice into the same class. Cancel the extra bookings, then restart.');
    }
  }
  for (const [Model, old, replacement] of SUPERSEDED) {
    try {
      const present = new Set((await Model.collection.indexes()).map((i) => i.name));
      // Never remove an index unless its replacement is really there.
      if (present.has(old) && present.has(replacement)) {
        await Model.collection.dropIndex(old);
        console.log(`Migration: dropped index ${Model.collection.collectionName}.${old} (replaced by a wider one)`);
      }
    } catch (err) {
      console.error('Index migration failed:', err.message);
    }
  }
};

// Idempotent, safe to run on every start. Mongoose creates new indexes but never drops old
// ones, so the legacy platform-wide unique index on member email has to be removed by hand.
const run = async () => {
  try {
    const indexes = await Member.collection.indexes();
    if (indexes.some((i) => i.name === 'email_1')) {
      await Member.collection.dropIndex('email_1');
      console.log('Migration: dropped legacy members.email_1 (email is now unique per gym)');
    }
  } catch (err) {
    // The collection may not exist yet (fresh database), which is fine.
    if (err.codeName !== 'NamespaceNotFound' && err.code !== 26) console.error('Migration failed:', err.message);
  }
  // A plan used to name one branch (or none, meaning all); it now names a list. One pass turns the old field
  // into the list and removes it, and a plan with no branch becomes an empty list ("every branch").
  try {
    const res = await MembershipPlan.collection.updateMany(
      { branchId: { $exists: true } },
      [{ $set: { branchIds: { $cond: [{ $ifNull: ['$branchId', false] }, ['$branchId'], []] } } }, { $unset: 'branchId' }]
    );
    if (res.modifiedCount) console.log(`Migration: moved ${res.modifiedCount} membership plan(s) from branchId to branchIds`);
  } catch (err) {
    if (err.codeName !== 'NamespaceNotFound' && err.code !== 26) console.error('Plan migration failed:', err.message);
  }
  await Member.createIndexes();
  await dropSuperseded();
};

module.exports = { run };
