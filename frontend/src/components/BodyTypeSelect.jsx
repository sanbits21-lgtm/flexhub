import { memberPlansAPI } from '../services/api';
import { BODY_TYPES } from '../utils/bodyTypes';

// The trainer's grouping of a member, used to choose who receives a plan. Saved as soon as it is picked.
export default function BodyTypeSelect({ memberId, value, onChange, onError, label = 'Body type' }) {
  const choose = async (next) => {
    const before = value;
    onChange(next);
    try { await memberPlansAPI.setBodyType(memberId, next || null); } catch (e) { onChange(before); onError?.(e.response?.data?.message || 'Could not save the body type.'); }
  };
  return (
    <select aria-label={label} value={value || ''} onChange={(e) => choose(e.target.value)} className="rounded border px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100">
      <option value="">Not set</option>
      {BODY_TYPES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
    </select>
  );
}
