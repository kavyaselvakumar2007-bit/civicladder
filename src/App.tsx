// CivicLadder — voice-first civic complaint app for Chennai.
// One screen, one obvious action: Speak -> Confirm -> Track.
import { useState, useEffect, useRef, useCallback } from 'react';
import { ListOrdered as LadderIcon, Keyboard } from 'lucide-react';

import MicOrb from '@/components/MicOrb';
import StepIndicator from '@/components/StepIndicator';
import ConfirmCard from '@/components/ConfirmCard';
import SuccessCard from '@/components/SuccessCard';
import StatusView from '@/components/StatusView';
import MyComplaints from '@/components/MyComplaints';
import DemoControls from '@/components/DemoControls';
import Toast from '@/components/Toast';

import voiceAdapter from '@/voice/voiceAdapter';
import api from '@/api/client';
import { makeT, spellId } from '@/i18n';

const LANGS = ['en', 'ta'];
const MY_IDS_KEY = 'civicladder.myIds';

type View =
  | { name: 'speak' }
  | { name: 'confirm'; draft: any }
  | { name: 'success'; complaint: any }
  | { name: 'status'; id: string; initialComplaint?: any };

export default function App() {
  const [lang, setLangState] = useState(() => {
    try { const v = localStorage.getItem('civicladder.lang'); return v === 'ta' ? 'ta' : 'en'; } catch { return 'en'; }
  });
  const setLang = useCallback((l: string) => {
    setLangState(l);
    try { localStorage.setItem('civicladder.lang', l); } catch { /* storage unavailable */ }
    voiceAdapter.stop();
  }, []);
  const [tamilVoice, setTamilVoice] = useState(true);
  useEffect(() => {
    const check = () => setTamilVoice(voiceAdapter.hasVoice('ta'));
    check();
    return voiceAdapter.onVoicesChanged(check);
  }, []);
  const t = makeT(lang);

  const [supported, setSupported] = useState(true);
  const [micError, setMicError] = useState(null); // 'denied' | 'no-speech' | 'network' | ...
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [showTyped, setShowTyped] = useState(false);
  const [typedText, setTypedText] = useState('');

  const [view, setView] = useState({ name: 'speak' });
  const [statusReply, setStatusReply] = useState(null); // { spoken, display }
  const [myIds, setMyIds] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem(MY_IDS_KEY) || '[]');
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^CL-\d+$/.test(x)) : [];
    } catch { return []; }
  });
  const [clock, setClock] = useState(null);
  const [backendOk, setBackendOk] = useState<boolean | null>(null); // null = checking

  const stopListenRef = useRef(null);

  useEffect(() => {
    setSupported(voiceAdapter.isSupported() && voiceAdapter.recognitionSupported());
    api.getClock('en').then(setClock).catch(() => {});
    checkBackend();
  }, []);

  const checkBackend = useCallback(() => {
    setBackendOk(null);
    api.health().then(() => setBackendOk(true)).catch(() => setBackendOk(false));
  }, []);

  const showToast = useCallback((msg) => setToast(msg), []);

  // Map API errors to a friendly, accurate message (and flag a dead backend).
  const failMessage = useCallback((e: any) => {
    if (e?.code === 'BACKEND_UNAVAILABLE' || e?.code === 'NETWORK_ERROR' || e?.code === 'TIMEOUT') setBackendOk(false);
    if (e?.code === 'BACKEND_UNAVAILABLE') return t('backendUnavailable');
    if (e?.code === 'TIMEOUT') return t('serverSlow');
    if (e?.code === 'BAD_LOCATION') return t('locationMissing');
    return t('networkError');
  }, [t]);

  const addMyId = useCallback((id) => {
    setMyIds((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, 50);
      try { localStorage.setItem(MY_IDS_KEY, JSON.stringify(next)); } catch { /* storage full */ }
      return next;
    });
  }, []);

  // ---------- the shared pipeline (voice and typed both end here) ----------

  const runPipeline = useCallback(async (text, alternatives: string[] = []) => {
    setBusy(true);
    setTranscript(text);
    try {
      const res = await api.interpret(text, lang, myIds, alternatives);
      if (res.intent === 'file' && res.draft) {
        voiceAdapter.speak(t('confirmTitle'), lang);
        setView({ name: 'confirm', draft: { ...res.draft, rawText: res.draft.heardAs && alternatives.length ? alternatives[res.draft.usedAlternativeIndex ?? 0] || text : text } });
      } else if (res.intent === 'status') {
        if (res.needId) {
          voiceAdapter.speak(t('askForId'), lang);
          setStatusReply({ spoken: t('askForId'), display: t('askForId') });
        } else if (res.notFound) {
          voiceAdapter.speak(t('notFound'), lang);
          setStatusReply({ spoken: t('notFound'), display: t('notFound') });
        } else if (res.complaint) {
          voiceAdapter.speak(res.spokenReply, lang);
          setStatusReply({ spoken: res.spokenReply, display: res.displayReply });
          setView({ name: 'status', id: res.complaint.id, initialComplaint: res.complaint });
        }
      } else {
        const msg = res.spokenReply || t('unknownReply');
        voiceAdapter.speak(msg, lang);
        setStatusReply({ spoken: msg, display: res.displayReply || msg });
      }
    } catch (e) {
      showToast(failMessage(e));
    } finally {
      setBusy(false);
    }
  }, [lang, myIds, t, showToast, failMessage]);

  // ---------- voice ----------

  const startListening = useCallback(() => {
    if (!supported) return;
    setMicError(null);
    setTranscript('');
    setStatusReply(null);
    setListening(true);
    stopListenRef.current = voiceAdapter.listen({
      lang,
      onInterim: (text) => setTranscript(text),
      onFinal: (text, alternatives) => {
        setListening(false);
        runPipeline(text, alternatives || []);
      },
      onError: (err) => {
        setListening(false);
        if (err === 'not-allowed' || err === 'service-not-allowed') setMicError('denied');
        else if (err === 'no-speech') { setMicError('no-speech'); showToast(t('noSpeech')); }
        else if (err === 'network') showToast(t('networkError'));
        else if (err === 'aborted') { /* user stopped */ }
        else showToast(t('noSpeech'));
      },
    });
  }, [supported, lang, runPipeline, showToast, t]);

  const stopListening = useCallback(() => {
    if (stopListenRef.current) stopListenRef.current();
    stopListenRef.current = null;
    setListening(false);
  }, []);

  useEffect(() => () => { if (stopListenRef.current) stopListenRef.current(); voiceAdapter.stop(); }, []);

  // ---------- registration ----------

  const registerComplaint = useCallback(async (payload) => {
    setBusy(true);
    try {
      const complaint = await api.createComplaint(payload, lang);
      if (!complaint || !complaint.id) throw Object.assign(new Error('BACKEND_UNAVAILABLE'), { code: 'BACKEND_UNAVAILABLE' });
      addMyId(complaint.id);
      const spoken = t('registeredSpoken', { id: spellId(complaint.id, lang), date: friendlyDeadline(complaint.level_deadline) });
      voiceAdapter.speak(spoken, lang);
      setView({ name: 'success', complaint });
    } catch (e) {
      showToast(failMessage(e));
    } finally {
      setBusy(false);
    }
  }, [lang, addMyId, showToast, t, failMessage]);

  const friendlyDeadline = (iso) =>
    new Date(iso).toLocaleString(lang === 'ta' ? 'ta-IN' : 'en-IN', {
      weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
    });

  const resetToSpeak = () => {
    setView({ name: 'speak' });
    setTranscript('');
    setStatusReply(null);
  };

  const currentStep = view.name === 'speak' ? 1 : view.name === 'confirm' ? 2 : 3;

  return (
    <div className="min-h-screen flex flex-col">
      <Header lang={lang} setLang={setLang} t={t} />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pb-16">
        <div className="sticky top-0 z-10 bg-cream/90 backdrop-blur py-3 -mx-4 px-4">
          <StepIndicator step={currentStep} lang={lang} />
        </div>

        {backendOk === false && (
          <div className="mb-4 rounded-2xl bg-warn-wash border border-warn/30 text-warn px-4 py-3 text-sm font-semibold flex items-center justify-between gap-3" role="alert">
            <span>{t('backendUnavailable')}</span>
            <button type="button" onClick={checkBackend} className="underline underline-offset-4 shrink-0">{t('retry')}</button>
          </div>
        )}

        {lang === 'ta' && !tamilVoice && (
          <div className="mb-4 rounded-2xl bg-warn-wash border border-warn/30 text-warn px-4 py-3 text-sm font-semibold" role="status">
            {t('noTamilVoice')}
          </div>
        )}

        {/* voice support banner */}
        {!supported && (
          <div className="mb-4 rounded-2xl bg-warn-wash border border-warn/30 text-warn px-4 py-3 text-sm font-semibold" role="alert">
            {t('voiceUnsupported')}
          </div>
        )}
        {micError === 'denied' && (
          <div className="mb-4 rounded-2xl bg-danger-wash border border-danger/30 text-danger px-4 py-3 text-sm font-semibold" role="alert">
            {t('micDenied')}
          </div>
        )}

        {view.name === 'speak' && (
          <section className="animate-fade-up">
            <MicOrb
              listening={listening}
              onClick={listening ? stopListening : startListening}
              lang={lang}
              disabled={busy}
            />

            <div className="mt-4 min-h-[56px] text-center px-4" aria-live="polite">
              {transcript ? (
                <p className="text-[15px] text-ink/80 italic">“{transcript}”</p>
              ) : (
                <p className="text-sm text-ink/45">{t('transcriptPlaceholder')}</p>
              )}
            </div>

            <div className="mt-4 text-center">
              <div className="text-xs font-semibold uppercase tracking-widest text-ink/45 mb-2.5">{t('tryThese')}</div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap justify-center gap-2">
                {[t('example1'), t('example2'), t('example3')].map((ex) => (
                  <button key={ex} type="button" className="chip" disabled={busy} onClick={() => runPipeline(ex)}>
                    “{ex}”
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 text-center">
              <button type="button" className="inline-flex items-center gap-1.5 text-accent-dark font-semibold underline underline-offset-4 min-h-[44px] hover:text-accent" onClick={() => setShowTyped((s) => !s)}>
                <Keyboard size={17} /> {t('typeInstead')}
              </button>
              {showTyped && (
                <form
                  className="mt-3 flex gap-2 max-w-md mx-auto animate-fade-up"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (typedText.trim() && !busy) { runPipeline(typedText.trim()); setTypedText(''); }
                  }}
                >
                  <input
                    type="text"
                    value={typedText}
                    onChange={(e) => setTypedText(e.target.value)}
                    placeholder={t('typePlaceholder')}
                    aria-label={t('typeInstead')}
                    className="flex-1 rounded-2xl border border-ink/15 bg-white px-4 py-3 text-base min-h-[48px] focus:border-accent"
                  />
                  <button type="submit" disabled={busy || !typedText.trim()} className="btn-primary">{t('submitTyped')}</button>
                </form>
              )}
            </div>

            {statusReply && (
              <div className="mt-6 card p-5 text-center animate-fade-up" aria-live="polite">
                <p className="text-[15px] text-ink/80">{statusReply.display}</p>
              </div>
            )}
          </section>
        )}

        {view.name === 'confirm' && (
          <section className="mt-4">
            <ConfirmCard
              draft={view.draft}
              onConfirm={registerComplaint}
              onSpeakAgain={resetToSpeak}
              busy={busy || backendOk === false}
              lang={lang}
            />
          </section>
        )}

        {view.name === 'success' && (
          <section className="mt-4">
            <SuccessCard complaint={view.complaint} lang={lang} />
            <div className="mt-5 text-center">
              <button type="button" onClick={resetToSpeak} className="btn-secondary">{t('tapAndSpeak')}</button>
            </div>
          </section>
        )}

        {view.name === 'status' && (
          <section className="mt-4">
            <StatusView
              complaintId={view.id}
              initialComplaint={view.initialComplaint}
              lang={lang}
              onBack={resetToSpeak}
            />
            {statusReply && (
              <div className="mt-5 card p-5 text-center" aria-live="polite">
                <p className="text-[15px] text-ink/80">{statusReply.display}</p>
              </div>
            )}
          </section>
        )}

        <div className="mt-8 space-y-4">
          <MyComplaints ids={myIds} lang={lang} onOpen={(id) => { setStatusReply(null); setView({ name: 'status', id }); }} />
          <DemoControls lang={lang} clock={clock} onClockChanged={setClock} onToast={showToast} />
        </div>
      </main>

      <Toast toast={toast} onDone={() => setToast(null)} />
    </div>
  );
}

// ---------- header ----------

function Header({ lang, setLang, t }: { lang: string; setLang: (l: string) => void; t: (k: string, p?: Record<string, unknown>) => string }) {
  return (
    <header className="w-full bg-white/70 backdrop-blur border-b border-ink/10">
      <div className="max-w-2xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-10 h-10 rounded-2xl bg-accent text-white flex items-center justify-center shrink-0" aria-hidden="true">
            <LadderIcon size={20} />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold leading-tight truncate">{t('appName')}</h1>
            <p className="text-xs text-ink/55 leading-tight truncate">{t('tagline')}</p>
          </div>
        </div>
        <LanguageSelector lang={lang} setLang={setLang} t={t} />
      </div>
    </header>
  );
}

function LanguageSelector({ lang, setLang, t }: { lang: string; setLang: (l: string) => void; t: (k: string, p?: Record<string, unknown>) => string }) {
  return (
    <div
      className="flex rounded-full bg-ink/5 p-1 border border-ink/10 shrink-0"
      role="group"
      aria-label="Language"
    >
      {LANGS.map((l) => {
        const active = lang === l;
        const disabled = false; // Phase 2: Tamil enabled
        return (
          <button
            key={l}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={disabled ? t('langTaComingSoon') : undefined}
            onClick={() => !disabled && setLang(l)}
            className={[
              'px-3.5 py-1.5 rounded-full text-sm font-semibold transition-all duration-200 min-h-[36px]',
              active ? 'bg-accent text-white shadow-soft' : disabled ? 'text-ink/35 cursor-not-allowed' : 'text-ink/60 hover:text-accent-dark',
            ].join(' ')}
          >
            {l === 'en' ? t('langEn') : t('langTa')}
          </button>
        );
      })}
    </div>
  );
}
