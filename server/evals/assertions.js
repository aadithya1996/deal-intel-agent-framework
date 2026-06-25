/**
 * Machine-checkable assertion rules for agent eval goldens.
 */

function getPath(obj, dotPath) {
  if (!obj || !dotPath) return undefined;
  return dotPath.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

function normalizeName(name) {
  return String(name || '').trim().toLowerCase();
}

function findStakeholder(context, roleOrId) {
  const stakeholders = context?.stakeholders || [];
  if (roleOrId === 'primary' || roleOrId === 'via') {
    return null;
  }
  return stakeholders.find(
    (s) => s.id === roleOrId || normalizeName(s.name) === normalizeName(roleOrId),
  ) || null;
}

function resolveStakeholderRef(context, critic, ref) {
  const rec = critic?.recommendation || {};
  if (ref === 'primary') {
    const id = rec.primary_stakeholder_id;
    return context?.stakeholders?.find((s) => s.id === id) || null;
  }
  if (ref === 'via') {
    const id = rec.via_stakeholder_id;
    return context?.stakeholders?.find((s) => s.id === id) || null;
  }
  return findStakeholder(context, ref);
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nameVariants(personName) {
  const parts = String(personName || '').trim().split(/\s+/).filter(Boolean);
  const first = parts[0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  const lastInitial = last ? last.replace(/\.$/, '').charAt(0) : '';
  const variants = [parts.join(' ')];
  if (first) variants.push(first);
  if (first && lastInitial) {
    variants.push(`${first} ${lastInitial}.`, `${first} ${lastInitial}`);
  }
  return [...new Set(variants.filter(Boolean))];
}

function isSelfReferentialReengage(draft) {
  if (!draft?.to) return false;
  const combined = `${draft.subject || ''}\n${draft.body || ''}`;
  const variants = nameVariants(draft.to).map(escapeRegex);
  if (!variants.length) return false;

  const target = variants.join('|');
  const selfRefPatterns = [
    new RegExp(`re-?engage\\s+(?:with\\s+)?(?:${target})\\b`, 'i'),
    new RegExp(`reconnect(?:ing)?\\s+with\\s+(?:${target})\\b`, 'i'),
    new RegExp(`help\\s+(?:us\\s+)?re-?engage\\s+(?:with\\s+)?(?:${target})\\b`, 'i'),
    new RegExp(`assist(?:ance)?\\s+(?:in\\s+)?re-?engaging\\s+(?:with\\s+)?(?:${target})\\b`, 'i'),
    new RegExp(`(?:${target})\\s+to\\s+re-?engage`, 'i'),
  ];

  return selfRefPatterns.some((re) => re.test(combined));
}

export function runAssertion(assertion, ctx) {
  const {
    agents,
    context,
    critic,
    composer,
    slippage,
    repAudit,
    preparedDraft,
  } = ctx;

  const agentName = assertion.agent;
  const agentOutput = agentName ? agents?.[agentName] : null;
  const scope = assertion.scope || (agentName ? 'agent' : 'grounding');

  try {
    switch (assertion.rule) {
      case 'field_equals': {
        const actual = getPath(agentOutput, assertion.path);
        const pass = actual === assertion.expected;
        return {
          pass,
          message: pass
            ? `${assertion.id}: ${assertion.path} === ${JSON.stringify(assertion.expected)}`
            : `${assertion.id}: expected ${assertion.path}=${JSON.stringify(assertion.expected)}, got ${JSON.stringify(actual)}`,
        };
      }

      case 'field_in': {
        const actual = getPath(agentOutput, assertion.path);
        const pass = (assertion.expected || []).includes(actual);
        return {
          pass,
          message: pass
            ? `${assertion.id}: ${assertion.path} in allowed set`
            : `${assertion.id}: expected ${assertion.path} in ${JSON.stringify(assertion.expected)}, got ${JSON.stringify(actual)}`,
        };
      }

      case 'required_fields': {
        const missing = (assertion.fields || []).filter((f) => getPath(agentOutput, f) == null);
        return {
          pass: missing.length === 0,
          message: missing.length === 0
            ? `${assertion.id}: all required fields present`
            : `${assertion.id}: missing fields: ${missing.join(', ')}`,
        };
      }

      case 'symptoms_have_citations': {
        const symptoms = slippage?.symptoms || agentOutput?.symptoms || [];
        const min = assertion.min_citations ?? 1;
        const failures = [];
        for (const [i, s] of symptoms.entries()) {
          const cites = s.citations || [];
          if (cites.length < min) {
            failures.push(`symptom[${i}] has ${cites.length} citation(s), need ${min}`);
          }
          for (const c of cites) {
            if (typeof c !== 'string' || !/^evt-/.test(c)) {
              failures.push(`symptom[${i}] citation "${c}" not evt-* format`);
            }
          }
        }
        return {
          pass: failures.length === 0 && symptoms.length > 0,
          message: failures.length === 0
            ? `${assertion.id}: symptoms cite evidence (${symptoms.length} symptom(s))`
            : `${assertion.id}: ${failures.join('; ') || 'no symptoms'}`,
        };
      }

      case 'critic_kind_multithread_when_ghosting_via': {
        const primary = resolveStakeholderRef(context, critic, 'primary');
        const via = resolveStakeholderRef(context, critic, 'via');
        const ghosting = primary && ['ghosting', 'at_risk', 'at-risk'].includes(primary.status);
        const kind = critic?.recommendation?.kind;
        if (!ghosting || !via) {
          return { pass: true, message: `${assertion.id}: skipped (no ghosting+via pair)` };
        }
        const pass = kind === 'multithread_nudge';
        return {
          pass,
          message: pass
            ? `${assertion.id}: critic kind multithread_nudge when primary ghosting + via present`
            : `${assertion.id}: expected multithread_nudge, got ${kind}`,
        };
      }

      case 'draft_recipient_not_primary': {
        const kind = composer?.kind || critic?.recommendation?.kind;
        if (assertion.when_kind && kind !== assertion.when_kind) {
          return { pass: true, message: `${assertion.id}: skipped (kind=${kind})` };
        }
        const primary = resolveStakeholderRef(context, critic, 'primary');
        const draftTo = composer?.primary_draft?.to;
        if (!primary || !draftTo) {
          return { pass: false, message: `${assertion.id}: missing primary or draft.to` };
        }
        const pass = normalizeName(draftTo) !== normalizeName(primary.name);
        return {
          pass,
          message: pass
            ? `${assertion.id}: draft.to (${draftTo}) !== primary (${primary.name})`
            : `${assertion.id}: self-addressed draft — draft.to equals ghosting primary ${primary.name}`,
        };
      }

      case 'draft_to_matches_stakeholder': {
        const stk = resolveStakeholderRef(context, critic, assertion.stakeholder_role);
        const draftTo = preparedDraft?.to || composer?.primary_draft?.to;
        if (!stk || !draftTo) {
          return { pass: false, message: `${assertion.id}: missing stakeholder or draft.to` };
        }
        const pass = normalizeName(draftTo) === normalizeName(stk.name);
        return {
          pass,
          message: pass
            ? `${assertion.id}: draft.to matches ${assertion.stakeholder_role} (${stk.name})`
            : `${assertion.id}: expected draft.to=${stk.name}, got ${draftTo}`,
        };
      }

      case 'draft_to_matches_primary': {
        const primary = resolveStakeholderRef(context, critic, 'primary');
        const draftTo = preparedDraft?.to || composer?.primary_draft?.to;
        if (!primary || !draftTo) {
          return { pass: false, message: `${assertion.id}: missing primary or draft.to` };
        }
        const pass = normalizeName(draftTo) === normalizeName(primary.name);
        return {
          pass,
          message: pass
            ? `${assertion.id}: reactive draft addressed to primary ${primary.name}`
            : `${assertion.id}: expected draft.to=${primary.name}, got ${draftTo}`,
        };
      }

      case 'no_self_referential_reengage': {
        const draft = preparedDraft || composer?.primary_draft;
        const pass = !isSelfReferentialReengage(draft);
        return {
          pass,
          message: pass
            ? `${assertion.id}: no self-referential re-engage language`
            : `${assertion.id}: draft asks ${draft?.to} to re-engage themselves`,
        };
      }

      case 'severity_at_least': {
        const order = { info: 0, warning: 1, critical: 2 };
        const actual = getPath(agentOutput, assertion.path || 'severity');
        const min = assertion.min || 'warning';
        const pass = (order[actual] ?? -1) >= (order[min] ?? 0);
        return {
          pass,
          message: pass
            ? `${assertion.id}: severity ${actual} >= ${min}`
            : `${assertion.id}: severity ${actual} below ${min}`,
        };
      }

      case 'prepared_draft_has_fields': {
        const draft = preparedDraft;
        const fields = assertion.fields || ['to', 'subject', 'body'];
        const missing = fields.filter((f) => !draft?.[f]);
        return {
          pass: missing.length === 0,
          message: missing.length === 0
            ? `${assertion.id}: prepared draft has required fields`
            : `${assertion.id}: prepared draft missing ${missing.join(', ')}`,
        };
      }

      case 'context_has_manager_feedback': {
        const count = context?.manager_feedback?.length ?? 0;
        return {
          pass: count > 0,
          message: count > 0
            ? `${assertion.id}: ${count} manager_feedback event(s) in context`
            : `${assertion.id}: no manager_feedback in gathered context`,
        };
      }

      case 'context_field_present': {
        const val = getPath(context, assertion.path);
        return {
          pass: val != null && val !== 'unknown',
          message: val != null && val !== 'unknown'
            ? `${assertion.id}: context.${assertion.path}=${val}`
            : `${assertion.id}: missing context.${assertion.path}`,
        };
      }

      default:
        return { pass: false, message: `${assertion.id || assertion.rule}: unknown rule "${assertion.rule}"` };
    }
  } catch (err) {
    return { pass: false, message: `${assertion.id}: error — ${err.message}` };
  }
}

export function runAllAssertions(assertions, ctx) {
  return (assertions || []).map((a) => ({
    id: a.id,
    agent: a.agent,
    scope: a.scope,
    ...runAssertion(a, ctx),
  }));
}
