import { useState } from 'react';
import { fieldClass, toolBtn } from './ListToolbar';

// Where the gym is, for members' check-in by phone location. The owner stands at the gym and taps the button; the phone's
// position is saved as the centre of the check-in circle. `value` is { lat, lng, radiusM } or null.
const here = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('This browser cannot read your location.')); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => reject(new Error(e.code === 1 ? 'Location is blocked. Allow it in your browser settings and try again.' : 'Could not read your location. Try again near a window.')),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
  );
});

export default function BranchLocationField({ value, onChange }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const set = !!(value && Number.isFinite(value.lat) && Number.isFinite(value.lng));

  const capture = async () => {
    setBusy(true); setNote('');
    try {
      const p = await here();
      onChange({ lat: p.lat, lng: p.lng, radiusM: value?.radiusM || 100 });
      setNote(p.accuracy > 50 ? `Saved, but your phone is only sure to about ${Math.round(p.accuracy)} m. Try again outdoors for a better spot.` : 'Location captured.');
    } catch (err) { setNote(err.message); } finally { setBusy(false); }
  };

  return (
    <fieldset className="rounded-xl border border-gray-200 p-3 space-y-2 dark:border-gray-700">
      <legend className="px-1 text-sm font-semibold text-gray-700 dark:text-gray-300">Gym location (for check-in by phone)</legend>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {set ? `Set (${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}).` : 'Not set.'} Stand at the gym entrance and tap the button, using the device you are holding there.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={capture} disabled={busy} className={toolBtn}>{busy ? 'Reading location...' : set ? 'Update to where I am now' : 'Use my current location'}</button>
        {set && <button type="button" onClick={() => { onChange(null); setNote('Location cleared. Members cannot check in by phone until it is set again.'); }} className={toolBtn}>Clear</button>}
      </div>
      {set && (
        <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          Check-in distance
          <input type="number" min="50" max="300" step="10" aria-label="Check-in distance in metres" value={value.radiusM ?? 100}
            onChange={(e) => onChange({ ...value, radiusM: e.target.value === '' ? '' : Number(e.target.value) })} className={`${fieldClass} w-24`} />
          metres (50 to 300)
        </label>
      )}
      {note && <p role="status" className="text-xs text-gray-600 dark:text-gray-400">{note}</p>}
    </fieldset>
  );
}
