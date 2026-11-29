import { useEffect, useState } from 'react';
import { Card, ErrorText, H, Muted, Toggle } from './ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

// The member's own say over promotional WhatsApp messages (offers, birthday wishes) from their gym. Shown only when the gym uses WhatsApp
// campaigns. Membership reminders are not affected. Replying STOP to any WhatsApp message from the gym also ends them.
export function WhatsAppConsent({ initial }: { initial: boolean }) {
  const { can } = useAuth();
  const [on, setOn] = useState(initial);
  // The profile may be refreshed after this first shows: follow it, or a stale value stays on screen.
  useEffect(() => { setOn(initial); }, [initial]);
  const [error, setError] = useState<string | null>(null);
  if (!can('features:whatsappBulk')) return null;

  const change = async (next: boolean) => {
    setError(null);
    const before = on;
    setOn(next);
    try { const r = await api.put<{ whatsappMarketingOptIn: boolean }>('/member-app/me/whatsapp', { marketing: next }); setOn(r.whatsappMarketingOptIn); } catch (e) { setOn(before); setError(e instanceof Error ? e.message : 'Could not save your choice.'); }
  };

  return (
    <Card>
      <H>WhatsApp offers</H>
      <Toggle label="Send me offers and birthday wishes on WhatsApp" hint="Off by default. You still get messages about your own membership. Reply STOP to any message to stop them all." value={on} onChange={(v) => { void change(v); }} />
      <ErrorText>{error}</ErrorText>
      <Muted>You can change this any time.</Muted>
    </Card>
  );
}
