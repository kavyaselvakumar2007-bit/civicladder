// Interpret + complaints + demo + clock routes.

import { Router } from 'express';
import db from '../db.js';
import { runEscalations } from '../escalation.js';
import { extractBest } from '../nlp/extract.js';
import { LEVELS, CATEGORIES, SEVERITIES, windowFor } from '../config.js';
import { badRequest, isNonEmptyString, isLang } from './util.js';
import { askIdReply, notFoundReply, unknownReply, statusReply } from '../messages.js';
import { toEnglishLocation } from '../nlp/extract.js';

const router = Router();

// ---------- complaint shaping ----------

function simNow() {
  return Date.now() + db.getClockOffset();
}

// Complaint + ladder info, after running the escalation pass.
function complaintView(id) {
  runEscalations(simNow());
  const c = db.getComplaint(id);
  if (!c) return null;
  const escalations = db.getEscalations(id);
  const now = simNow();
  const deadlineMs = new Date(c.level_deadline).getTime();
  return {
    ...c,
    overdue: c.status !== 'RESOLVED' && deadlineMs < now,
    msToDeadline: deadlineMs - now,
    levels: LEVELS,
    escalations,
    simulatedNow: new Date(now).toISOString(),
  };
}

// ---------- POST /api/interpret ----------

router.post('/interpret', (req, res) => {
  const { text, lang, knownIds, alternatives } = req.body || {};
  if (!isNonEmptyString(text)) return badRequest(res, 'EMPTY_TEXT');
  if (!isLang(lang)) return badRequest(res, 'BAD_LANG');

  const ids = Array.isArray(knownIds)
    ? knownIds.filter((s) => isNonEmptyString(s, 40)).map((s) => s.trim().toUpperCase())
    : [];
  const candidates = [text, ...(Array.isArray(alternatives) ? alternatives : [])]
    .filter((s) => isNonEmptyString(s, 500))
    .map((s) => s.trim())
    .filter((s, i, a) => a.indexOf(s) === i)
    .slice(0, 6);
  const { result, usedIndex } = extractBest(candidates, lang, ids);

  if (result.intent === 'status') {
    const target = result.spokenId || ids[0] || null;
    if (!target) return res.json({ intent: 'status', needId: true, ...askIdReply(lang) });
    const view = complaintView(target);
    if (!view) return res.json({ intent: 'status', notFound: true, complaintId: target, ...notFoundReply(target, lang) });
    return res.json({ intent: 'status', complaint: view, ...statusReply(view, lang) });
  }

  if (result.intent === 'file') {
    return res.json({ intent: 'file', draft: { ...result, heardAs: candidates[0], usedAlternativeIndex: usedIndex } });
  }

  return res.json({ intent: 'unknown', ...unknownReply(lang) });
});

// ---------- POST /api/complaints ----------

router.post('/complaints', (req, res) => {
  const { category, location_text, city, severity, original_text, lang } = req.body || {};
  if (!CATEGORIES.includes(category)) return badRequest(res, 'BAD_CATEGORY');
  if (!SEVERITIES.includes(severity)) return badRequest(res, 'BAD_SEVERITY');
  if (!isNonEmptyString(location_text, 200)) return badRequest(res, 'BAD_LOCATION');
  if (!isNonEmptyString(original_text, 2000)) return badRequest(res, 'BAD_ORIGINAL_TEXT');
  if (!isLang(lang)) return badRequest(res, 'BAD_LANG');

  const nowMs = simNow();
  const createdAt = new Date(nowMs).toISOString();
  const levelDeadline = new Date(nowMs + windowFor(severity)).toISOString();

  const summaryEn = `${category.charAt(0)}${category.slice(1).toLowerCase()} reported at ${toEnglishLocation(location_text.trim(), lang)}`;

  const complaint = db.insertComplaint({
    category,
    location_text: location_text.trim(),
    city: isNonEmptyString(city, 100) ? city.trim() : 'Chennai',
    severity,
    original_text: original_text.trim(),
    lang,
    summary_en: summaryEn,
    createdAtIso: createdAt,
    levelDeadlineIso: levelDeadline,
  });

  // Same shape as GET /api/complaints/:id so the UI never sees a partial object.
  return res.status(201).json(complaintView(complaint.id));
});

// ---------- GET /api/complaints?ids= ----------

router.get('/complaints', (req, res) => {
  const idsParam = String(req.query.ids || '');
  const ids = idsParam.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 100);
  if (!ids.length) return res.json({ complaints: [] });
  const complaints = db.getComplaintsByIds(ids).map((c) => {
    const now = simNow();
    const deadlineMs = new Date(c.level_deadline).getTime();
    return { ...c, overdue: c.status !== 'RESOLVED' && deadlineMs < now, msToDeadline: deadlineMs - now, simulatedNow: new Date(now).toISOString() };
  });
  return res.json({ complaints });
});

// ---------- GET /api/complaints/:id ----------

router.get('/complaints/:id', (req, res) => {
  const id = String(req.params.id || '').toUpperCase();
  const view = complaintView(id);
  if (!view) return badRequest(res, 'NOT_FOUND', 404);
  return res.json(view);
});

// ---------- POST /api/complaints/:id/resolve ----------

router.post('/complaints/:id/resolve', (req, res) => {
  const id = String(req.params.id || '').toUpperCase();
  runEscalations(simNow());
  const existing = db.getComplaint(id);
  if (!existing) return badRequest(res, 'NOT_FOUND', 404);
  const updated = db.resolveComplaint(id, new Date(simNow()).toISOString());
  return res.json({ ...updated, simulatedNow: new Date(simNow()).toISOString() });
});

// ---------- demo + clock ----------

router.post('/demo/advance', (req, res) => {
  const days = Number(req.body?.days);
  if (!Number.isFinite(days) || days <= 0 || days > 365) return badRequest(res, 'BAD_DAYS');
  db.setClockOffset(db.getClockOffset() + Math.round(days * 24 * 60 * 60 * 1000));
  runEscalations(simNow());
  return res.json({ clockOffsetMs: db.getClockOffset(), simulatedNow: new Date(simNow()).toISOString() });
});

router.post('/demo/reset', (_req, res) => {
  db.setClockOffset(0);
  return res.json({ clockOffsetMs: 0, simulatedNow: new Date(simNow()).toISOString() });
});

router.get('/clock', (_req, res) => {
  return res.json({ clockOffsetMs: db.getClockOffset(), simulatedNow: new Date(simNow()).toISOString() });
});

export default router;
