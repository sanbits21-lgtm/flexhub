import { ArrowRight, Headset } from 'lucide-react';

// "Contact support" opens an email to VITE_SUPPORT_EMAIL (the same address the billing page uses). With no address configured there is
// nowhere to send people, so the card is not shown at all rather than offering a button that goes nowhere.
const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;
export const supportHref = () => (SUPPORT_EMAIL ? `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('FitzyClub support')}` : null);

/** A soft card in the sidebar, in both themes. */
export default function HelpCard() {
  if (!SUPPORT_EMAIL) return null;
  return (
    <div className="rounded-2xl border border-[#DDEFE7] bg-[#F1F8F6] p-4 dark:border-gray-700 dark:bg-gray-800">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-accent-strong shadow-sm dark:bg-gray-900 dark:text-accent"><Headset className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-900 dark:text-gray-100">Need help?</p>
          <p className="text-xs leading-snug text-gray-600 dark:text-gray-300">Our support team is here for you.</p>
        </div>
      </div>
      <a href={supportHref()} className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-accent-strong px-4 py-1.5 text-sm font-medium text-accent-strong transition hover:bg-white dark:border-accent dark:text-accent dark:hover:bg-gray-900">
        Contact support <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </a>
    </div>
  );
}
