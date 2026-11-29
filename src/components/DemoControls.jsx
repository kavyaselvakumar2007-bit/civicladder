// DemoControls: collapsed drawer with simulated-clock buttons.
import { useState } from 'react';
import { ChevronDown, ChevronUp, Clock } from 'lucide-react';
import { demoAdvance, demoReset } from '@/api/client';
import { makeT } from '@/i18n';

export default function DemoControls({ lang, clock, onClockChanged, onToast }) {
  const t = makeT(lang);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (fn) => {
    setBusy(true);
    try {
      const res = await fn();
      onClockChanged(res);
    } catch {
      onToast(t('networkError'));
    } finally {
      setBusy(false);
    }
  };

  const simTime = clock?.simulatedNow
    ? new Date(clock.simulatedNow).toLocaleString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
        weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
      })
    : '—';

  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-5 py-3.5 min-h-[48px] text-sm font-semibold text-ink/70 hover:text-accent-dark transition-colors"
      >
        <span className="flex items-center gap-2"><Clock size={16} /> {t('demoControls')}</span>
        {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>
      {open && (
        <div className="px-5 pb-5 pt-1 border-t border-ink/10 animate-fade-up">
          <div className="flex items-center gap-2 text-sm text-ink/70 mb-4">
            <span className="font-semibold">{t('simulatedTime')}:</span>
            <span className="font-bold text-accent-dark">{simTime}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[1, 3, 7].map((d) => (
              <button key={d} type="button" disabled={busy} onClick={() => act(() => demoAdvance(d, lang))} className="btn-secondary !min-h-[44px] text-sm">
                {t(`advance${d === 1 ? '1' : d === 3 ? '3' : '7'}`)}
              </button>
            ))}
            <button type="button" disabled={busy} onClick={() => act(() => demoReset(lang))} className="btn-secondary !min-h-[44px] text-sm">
              {t('resetDemo')}
            </button>
          </div>
          <p className="mt-3 text-xs text-ink/45">{clock?.clockOffsetMs > 0 ? `+${Math.round(clock.clockOffsetMs / 86400000)} days ahead` : 'Real time'}</p>
        </div>
      )}
    </div>
  );
}
