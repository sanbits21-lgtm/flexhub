// "Remind on WhatsApp" for members whose plan is ending or has ended. It opens WhatsApp with the message already written, to the
// member's number. Nothing is sent by the server: the person reads it and taps send themselves. Same wording as the mobile app.

const DAY = 86400000;

/** True when a plan ends within `days` days, or has already ended. Members with no plan end date are never reminded. */
export const needsReminder = (member, days = 7, now = Date.now()) => {
  if (!member || member.isActive === false || !member.membershipEnd) return false;
  const end = new Date(member.membershipEnd).getTime();
  return Number.isFinite(end) && end - now <= days * DAY;
};

const fmt = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export const renewalMessage = ({ name, gym, planName, endsOn }, now = Date.now()) => {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  const plan = planName ? `${planName} membership` : 'membership';
  const when = endsOn ? (new Date(endsOn).getTime() < now ? `ended on ${fmt(endsOn)}` : `ends on ${fmt(endsOn)}`) : 'needs renewing';
  return `Hi ${first}, this is ${gym || 'your gym'}. Your ${plan} ${when}. Reply here or drop by the front desk to renew and keep your progress going. Thank you!`;
};
