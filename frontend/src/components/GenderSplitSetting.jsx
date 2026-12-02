import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useFeature } from '../hooks/useFeature';
import { tenantSettingsAPI } from '../services/api';

// The owner's choice about what members see beside the busy times. Off unless switched on.
export default function GenderSplitSetting() {
  const { user } = useAuth();
  const peakHours = useFeature('features:peakHours');
  const show = user?.role === 'tenant-admin' && peakHours;
  const [on, setOn] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (show) tenantSettingsAPI.get().then((r) => setOn(!!r.data.showGenderSplit)).catch(() => {});
  }, [show]);

  if (!show || on === null) return null;
  const change = async (next) => {
    setOn(next); setError('');
    try { await tenantSettingsAPI.setGenderSplit(next); } catch (e) { setOn(!next); setError(e.response?.data?.message || 'Could not save.'); }
  };

  return (
    <div className="rounded-2xl bg-white p-4 shadow dark:border dark:border-gray-700 dark:bg-gray-800">
      <label className="flex items-start gap-3 text-sm text-gray-900 dark:text-gray-100">
        <input type="checkbox" className="mt-1" checked={on} onChange={(e) => change(e.target.checked)} />
        <span>
          <span className="font-medium">Show members the share of men and women in the gym now</span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            Members always see how busy it is. With this on they also see a rough split, such as 30% women and 70% men, only while at
            least 10 people are inside, including at least 3 women and 3 men. It uses the gender saved on each member.
          </span>
        </span>
      </label>
      {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
