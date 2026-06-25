import { llmCall } from '../llm/client.js';
import { isLiveLlmMode } from '../config.js';
import { DEMO_DATA_BUILDER_SYSTEM_PROMPT } from '../llm/langgraph-prompts.js';
import { resolveAgentModel } from '../llm/model-router.js';

function deepReplaceStrings(value, replacements) {
  if (typeof value === 'string') {
    let out = value;
    for (const [from, to] of replacements) {
      if (from && to) out = out.split(from).join(to);
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => deepReplaceStrings(v, replacements));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deepReplaceStrings(v, replacements);
    }
    return out;
  }
  return value;
}

import { validateAndNormalizeTimelineHops } from './timeline-hops.js';

const CATALOG_STRIP_TYPES = new Set(['loss_rca', 'pattern_written', 'manager_feedback']);

export function sanitizeDemoCatalogEvents(events = []) {
  const cleaned = events
    .filter((evt) => evt && !CATALOG_STRIP_TYPES.has(evt.event_type))
    .map((evt) => ({
      id: evt.id,
      source: evt.source || 'crm',
      event_type: evt.event_type,
      ts: evt.ts,
      actor: evt.actor || 'System',
      payload: evt.payload || {},
      derived: evt.derived || null,
      hop: evt.hop != null ? Number(evt.hop) : undefined,
    }))
    .sort((a, b) => new Date(a.ts) - new Date(b.ts));

  return cleaned;
}

/**
 * Generate catalog events from a manager custom scenario prompt (live LLM only).
 */
export async function buildCustomDemoEvents({
  dealId,
  dealName,
  repName,
  repId,
  arr,
  customPrompt,
  stakeholders = [],
  replacements = [],
}) {
  const stakeholderBrief = stakeholders.map((s) => ({
    id: s.id,
    name: s.name,
    title: s.title,
    department: s.department,
    seniority: s.seniority,
  }));

  const userPrompt = `
Custom demo scenario (manager request):
"""
${customPrompt.trim()}
"""

Build a single-deal timeline catalog with these fixed identifiers:
- deal_id: ${dealId}
- deal_name: ${dealName}
- rep_id: ${repId}
- rep_name: ${repName}
- arr: ${arr}

Stakeholders (use these ids in payloads when referencing people):
${JSON.stringify(stakeholderBrief, null, 2)}

Timeline slider (CRITICAL):
- EXACTLY 4 forward hops — you MUST output timeline_hops[] with hop-specific labels for THIS scenario (never generic "Hop 1 discovery" copy-paste).
- Pick a fresh ~90–120 day calendar arc — do NOT reuse fixed dates like May 23 / May 25 / June 8 across runs.
- Tag every event with "hop": 1|2|3|4 matching which ingest batch it belongs to.
- Include exactly 2 catalog alert_raised + recommendation_made pairs (template triggers for hops 2–3) — retro agents still run only at hop 4 close.

Required narrative beats, woven into YOUR hop labels:
1. Discovery / velocity — hop 1 CRM only; stakeholders active/unengaged, no alert yet
2. Rot / decay — still hop 1 or early hop 2 per TIME_DECAY; no first-touch ghosting
3. First live alert — hop 2 ingest_through_ts crosses first alert_raised template
4. Second live alert OR mid-deal escalation — hop 3
5. Close — hop 4 deal_closed_* (no loss_rca / pattern_written in events array)

Guardrails:
- Timestamps ISO-8601, strictly ordered; event ids evt-{deal-slug}-NNN
- Use canonical failure-mode ids in derived fields where relevant
- Internally consistent stakeholder trajectories toward the scripted outcome

Return ONLY valid JSON matching the demo_data_builder schema including timeline_hops and hop-tagged events.
`;

  const raw = await llmCall({
    systemPrompt: DEMO_DATA_BUILDER_SYSTEM_PROMPT,
    userPrompt,
    responseFormat: 'json',
    temperature: 0.35,
    dealId,
    agentType: 'demo_data_builder',
    model: resolveAgentModel('demo_data_builder'),
  });

  const parsed = JSON.parse(raw);
  let events = sanitizeDemoCatalogEvents(parsed.events || []);
  if (replacements.length) {
    events = deepReplaceStrings(events, replacements);
  }
  const timeline_hops = validateAndNormalizeTimelineHops(parsed.timeline_hops, events);
  return { events, timeline_hops };
}

export async function resolveCustomDemoEvents({
  customPrompt,
  dealId,
  dealName,
  repName,
  repId,
  arr,
  stakeholders,
  replacements,
  fallbackEvents,
}) {
  if (isLiveLlmMode() && customPrompt?.trim()) {
    try {
      const built = await buildCustomDemoEvents({
        dealId,
        dealName,
        repName,
        repId,
        arr,
        customPrompt,
        stakeholders,
        replacements,
      });
      if (built.events.length >= 8 && built.timeline_hops?.length === 4) {
        return { events: built.events, timeline_hops: built.timeline_hops, source: 'llm_custom' };
      }
    } catch (err) {
      console.warn('[CustomDemoBuilder] LLM generation failed, using template fallback:', err.message);
    }
  }

  return {
    events: fallbackEvents,
    timeline_hops: null,
    source: isLiveLlmMode() ? 'template_fallback' : 'simulated_template',
  };
}
