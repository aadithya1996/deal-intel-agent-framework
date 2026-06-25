import db from '../db/database.js';

export function contactIdForStakeholder(dealId, stakeholderId) {
  if (!stakeholderId) return null;
  if (stakeholderId.startsWith(`${dealId}_`)) return stakeholderId;
  return `${dealId}_${stakeholderId}`;
}

export function stripDealPrefix(dealId, contactId) {
  if (!contactId) return null;
  const prefix = `${dealId}_`;
  return contactId.startsWith(prefix) ? contactId.slice(prefix.length) : contactId;
}

function findStakeholderInContext(context, stakeholderId) {
  if (!stakeholderId || !context?.stakeholders?.length) return null;
  const normalized = stripDealPrefix(context.deal_id, stakeholderId);
  return context.stakeholders.find(
    (s) => s.id === normalized || s.id === stakeholderId || s.contact_id === stakeholderId,
  ) || null;
}

function findStakeholderByName(context, name) {
  if (!name || !context?.stakeholders?.length) return null;
  const needle = String(name).trim().toLowerCase();
  return context.stakeholders.find((s) => s.name?.toLowerCase() === needle) || null;
}

function pickFallbackStakeholder(context, slippage) {
  const symptomIds = (slippage?.symptoms || [])
    .map((s) => s.stakeholder_id)
    .filter(Boolean);

  for (const id of symptomIds) {
    const stk = findStakeholderInContext(context, id);
    if (stk) return stk;
  }

  const priority = ['ghosting', 'at_risk', 'at-risk'];
  for (const status of priority) {
    const stk = context.stakeholders.find((s) => s.status === status);
    if (stk) return stk;
  }

  const economicBuyer = context.stakeholders.find((s) =>
    s.labels?.includes('economic_buyer') || /cfo|procurement|finance/i.test(s.title || ''),
  );
  if (economicBuyer) return economicBuyer;

  return context.stakeholders[0] || null;
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nameTokens(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  const first = parts[0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  const lastInitial = last ? last.replace(/\.$/, '').charAt(0) : '';
  return {
    full: parts.join(' '),
    first,
    lastInitial,
    firstLastInitial: lastInitial ? `${first} ${lastInitial}.` : first,
    firstLastNoDot: lastInitial ? `${first} ${lastInitial}` : first,
  };
}

function draftHasReengageLanguage(text) {
  return /re-?engage|reconnect(?:ing)?\s+with|help\s+(?:us\s+)?(?:re-?engage|with)|assist(?:ance)?\s+(?:in\s+)?re-?engaging/i.test(text || '');
}

function draftReferencesPerson(text, personName) {
  if (!text || !personName) return false;
  const { full, first, firstLastInitial, firstLastNoDot, lastInitial } = nameTokens(personName);
  const variants = [full, firstLastInitial, firstLastNoDot];
  if (first && lastInitial) variants.push(`${first}\\s+${escapeRegex(lastInitial)}\\.?`);
  const joined = variants.filter(Boolean).map((v) => escapeRegex(v)).join('|');
  return new RegExp(`\\b(?:${joined})\\b`, 'i').test(text);
}

function draftAsksRecipientToReengageSelf(draft, recipientName) {
  if (!draft || !recipientName) return false;
  const combined = `${draft.subject || ''}\n${draft.body || ''}`;
  if (!draftHasReengageLanguage(combined)) return false;
  return draftReferencesPerson(combined, recipientName);
}

function isGhostingOrAtRisk(stakeholder) {
  return stakeholder && ['ghosting', 'at_risk', 'at-risk'].includes(stakeholder.status);
}

function shouldRouteThroughVia({ kind, primary, via, draft }) {
  if (!via || !primary || via.id === primary.id) return false;
  if (kind === 'multithread_nudge') return true;
  if (!isGhostingOrAtRisk(primary)) return false;
  if (kind === 'reactive_email' && draft) {
    if (draftAsksRecipientToReengageSelf(draft, primary.name)) return true;
    const combined = `${draft.subject || ''}\n${draft.body || ''}`;
    if (draftHasReengageLanguage(combined) && draftReferencesPerson(combined, primary.name)) {
      return true;
    }
  }
  return false;
}

function fixRoutedDraft(draft, recipient, target) {
  if (!draft || !recipient || !target || recipient.id === target.id) return draft;

  const next = { ...draft, to: recipient.name };
  const recFirst = recipient.name.split(/\s+/)[0];
  const tgtFull = target.name;
  const tgtFirst = tgtFull.split(/\s+/)[0];
  const tgtTokens = nameTokens(target.name);

  const targetPatterns = [
    escapeRegex(recipient.name),
    escapeRegex(nameTokens(recipient.name).firstLastInitial),
    escapeRegex(nameTokens(recipient.name).firstLastNoDot),
  ].filter(Boolean);

  if (typeof next.body === 'string') {
    next.body = next.body.replace(/^Hi\s+[^,\n]+,/i, `Hi ${recFirst},`);
    for (const pat of targetPatterns) {
      next.body = next.body.replace(new RegExp(`re-?engage\\s+(?:with\\s+)?${pat}`, 'gi'), `reconnect with ${tgtFull}`);
      next.body = next.body.replace(
        new RegExp(`help\\s+(?:us\\s+)?re-?engage\\s+(?:with\\s+)?${pat}`, 'gi'),
        `help us reconnect with ${tgtFull}`,
      );
      next.body = next.body.replace(
        new RegExp(`assist(?:ance)?\\s+(?:in\\s+)?re-?engaging\\s+(?:with\\s+)?${pat}`, 'gi'),
        `help us reconnect with ${tgtFull}`,
      );
      next.body = next.body.replace(
        new RegExp(`reconnect(?:ing)?\\s+with\\s+${pat}`, 'gi'),
        `reconnect with ${tgtFull}`,
      );
    }
  }

  if (typeof next.subject === 'string') {
    if (/Assistance Needed to Re-engage/i.test(next.subject)) {
      next.subject = `Quick favor — reconnecting with ${tgtFirst}`;
    } else {
      for (const pat of targetPatterns) {
        next.subject = next.subject.replace(
          new RegExp(`re-?engage\\s+(?:with\\s+)?${pat}`, 'gi'),
          `Quick favor — reconnecting with ${tgtFirst}`,
        );
      }
    }
  }

  const targetPatternsForBody = [
    escapeRegex(tgtFull),
    escapeRegex(tgtTokens.firstLastInitial),
    escapeRegex(tgtTokens.firstLastNoDot),
  ].filter(Boolean);

  if (typeof next.body === 'string') {
    for (const pat of targetPatternsForBody) {
      next.body = next.body.replace(
        new RegExp(`re-?engage\\s+(?:with\\s+)?${pat}`, 'gi'),
        `reconnect with ${tgtFull}`,
      );
      next.body = next.body.replace(
        new RegExp(`help\\s+(?:us\\s+)?re-?engage\\s+(?:with\\s+)?${pat}`, 'gi'),
        `help us reconnect with ${tgtFull}`,
      );
    }
  }

  return next;
}

/**
 * Who the alert is about (at-risk / ghosting target).
 */
export function resolveAlertTargetStakeholder(context, { critic, slippage } = {}) {
  const primaryId = critic?.recommendation?.primary_stakeholder_id
    || slippage?.symptoms?.[0]?.stakeholder_id;

  if (primaryId) {
    const stk = findStakeholderInContext(context, primaryId);
    if (stk) return stk;
  }

  return pickFallbackStakeholder(context, slippage);
}

/**
 * Who receives the email draft vs who the play targets.
 */
export function resolveDraftRecipient(context, { critic, composer, slippage } = {}) {
  const rec = critic?.recommendation;
  const kind = composer?.kind || rec?.kind;
  const primary = findStakeholderInContext(context, rec?.primary_stakeholder_id);
  const via = findStakeholderInContext(context, rec?.via_stakeholder_id);
  const draft = composer?.primary_draft;

  if (draft?.to) {
    const byName = findStakeholderByName(context, draft.to);
    if (byName) {
      const selfRef = draftAsksRecipientToReengageSelf(draft, byName.name);

      if (selfRef && via && primary) {
        return { recipient: via, target: primary };
      }

      if (shouldRouteThroughVia({ kind, primary, via, draft }) && byName.id === primary?.id) {
        return { recipient: via, target: primary };
      }

      if (kind === 'multithread_nudge' && via && primary && byName.id === primary.id) {
        return { recipient: via, target: primary };
      }

      if (via && primary && byName.id === via.id && draftReferencesPerson(
        `${draft.subject || ''}\n${draft.body || ''}`,
        primary.name,
      ) === false && draftHasReengageLanguage(`${draft.subject || ''}\n${draft.body || ''}`)) {
        return { recipient: via, target: primary };
      }

      return { recipient: byName, target: primary?.id !== byName.id ? primary : null };
    }
  }

  if (kind === 'multithread_nudge' && via) {
    return { recipient: via, target: primary };
  }

  if (shouldRouteThroughVia({ kind, primary, via, draft })) {
    return { recipient: via, target: primary };
  }

  if (primary) return { recipient: primary, target: null };

  const fallback = pickFallbackStakeholder(context, slippage);
  return { recipient: fallback, target: null };
}

/**
 * Resolve an LLM stakeholder id/name to a contact that exists on the deal graph.
 * @deprecated Prefer resolveAlertTargetStakeholder / resolveDraftRecipient.
 */
export function resolveGroundedStakeholder(dealId, context, { stakeholderId, draftTo, slippage, critic } = {}) {
  const candidates = [
    stakeholderId,
    critic?.recommendation?.primary_stakeholder_id,
    critic?.recommendation?.via_stakeholder_id,
    slippage?.symptoms?.[0]?.stakeholder_id,
  ].filter(Boolean);

  for (const id of candidates) {
    const stk = findStakeholderInContext(context, id);
    if (stk) return stk;
  }

  if (draftTo) {
    const byName = findStakeholderByName(context, draftTo);
    if (byName) return byName;
  }

  return pickFallbackStakeholder(context, slippage);
}

export function hydrateDraftForStakeholder(dealId, draft, stakeholder) {
  if (!draft || !stakeholder) return draft;

  const next = { ...draft, to: stakeholder.name };
  const firstName = stakeholder.name?.split(/\s+/)[0];
  if (firstName && typeof next.body === 'string') {
    next.body = next.body.replace(/^Hi\s+[^,\n]+,/i, `Hi ${firstName},`);
  }
  return next;
}

export function preparePrimaryDraft(dealId, draft, context, { critic, composer, slippage } = {}) {
  if (!draft) return draft;

  const primary = findStakeholderInContext(context, critic?.recommendation?.primary_stakeholder_id);
  const via = findStakeholderInContext(context, critic?.recommendation?.via_stakeholder_id);
  let { recipient, target } = resolveDraftRecipient(context, { critic, composer, slippage });
  if (!recipient) return draft;

  let next = hydrateDraftForStakeholder(dealId, draft, recipient);

  if (draftAsksRecipientToReengageSelf(next, recipient.name) && via && primary) {
    recipient = via;
    target = primary;
    next = fixRoutedDraft(hydrateDraftForStakeholder(dealId, draft, via), via, primary);
  } else if (target && recipient.id !== target.id) {
    next = fixRoutedDraft(next, recipient, target);
  } else if (
    target
    && primary
    && via
    && recipient.id === primary.id
    && draftReferencesPerson(`${next.subject || ''}\n${next.body || ''}`, primary.name)
    && draftHasReengageLanguage(`${next.subject || ''}\n${next.body || ''}`)
  ) {
    recipient = via;
    next = fixRoutedDraft(hydrateDraftForStakeholder(dealId, draft, via), via, primary);
  }

  return next;
}

export function buildSuggestedActions({ slippage, repAudit, critic, composer }) {
  const actions = [];

  if (critic?.recommendation?.action_text) {
    actions.push(critic.recommendation.action_text);
  }

  for (const action of slippage?.suggested_actions || []) {
    if (action && !actions.includes(action)) actions.push(action);
  }

  for (const symptom of slippage?.symptoms || []) {
    if (symptom.detail) {
      const line = symptom.stakeholder_id
        ? `Address ${symptom.stakeholder_id}: ${symptom.detail}`
        : symptom.detail;
      if (!actions.includes(line)) actions.push(line);
    }
  }

  if (composer?.secondary_draft?.subject) {
    actions.push(`Route to rep: ${composer.secondary_draft.subject}`);
  }

  if (repAudit?.summary && repAudit.verdict !== 'clear') {
    actions.push(`Rep gap: ${repAudit.summary}`);
  }

  return actions.slice(0, 5);
}

export function resolveAlertContactId(dealId, stakeholderId) {
  const contactId = contactIdForStakeholder(dealId, stakeholderId);
  if (!contactId) return null;
  const contact = db.prepare(`SELECT id FROM contacts WHERE id = ?`).get(contactId);
  return contact ? contactId : null;
}
