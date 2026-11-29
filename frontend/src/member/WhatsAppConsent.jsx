import { useEffect, useState } from 'react';
import { memberApi, errorText } from './api';
import { useMemberAuth } from './MemberAuth';
import { Card, ErrorText, Muted } from './ui';

// The member's own say over promotional WhatsApp messages (offers, birthday wishes) from their gym. Shown only when the gym uses WhatsApp
// campaigns. Membership reminders are not affected by this. Replying STOP to any WhatsApp message from the gym also ends them.
export default function WhatsAppConsent({ initial }) {
  const { can } = useMemberAuth();
  const [on, setOn] = useState(!!initial);
  // The profile comes from the saved copy first and is then refreshed from the server: follow it, or a stale value stays on screen.
  useEffect(() => { setOn(!!initial); }, [initial]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!can('features:whatsappBulk')) return null;

  const toggle = async (checked) => {
    setBusy(true); setError('');
    try { const { data } = await memberApi.put('/member-app/me/whatsapp', { marketing: checked }); setOn(!!data.whatsappMarketingOptIn); } catch (err) { setError(errorText(err, 'Could not save your choice.')); } finally { setBusy(false); }
  };

  return (
    <Card className="space-y-3">
      <h2 className="font-extrabold text-gray-900 dark:text-gray-100">WhatsApp offers</h2>
      <label className="flex items-start gap-3 text-sm text-gray-800 dark:text-gray-100">
        <input type="checkbox" className="mt-1" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span>Send me offers and birthday wishes from my gym on WhatsApp.</span>
      </label>
      <Muted>Off by default. You will still get messages about your own membership (like a plan ending). Reply STOP to any message to stop all WhatsApp messages.</Muted>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
