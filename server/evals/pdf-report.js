import PDFDocument from 'pdfkit';
import { createWriteStream } from 'fs';
import path from 'path';
import { REPORTS_DIR } from './report.js';

const DIMENSION_LABELS = {
  input_handoff: 'Input handoff',
  job_to_be_done: 'Job to be done',
  outcome_alignment: 'Outcome alignment',
  agent_handoff: 'Agent handoff',
};

const JUDGE_SCORE_LABELS = {
  pipeline_quality: 'Pipeline quality',
  golden_alignment: 'Golden alignment',
  prompt_health: 'Prompt health',
  system_readiness: 'System readiness',
};

function wrapText(doc, text, { width = 500, indent = 0 } = {}) {
  if (!text) return;
  doc.text(String(text), { width, indent });
}

function sectionHeading(doc, title) {
  doc.moveDown(0.5);
  doc.fontSize(14).fillColor('#111827').text(title, { underline: true });
  doc.moveDown(0.35);
  doc.fontSize(10).fillColor('#374151');
}

function bullet(doc, text, { indent = 12 } = {}) {
  wrapText(doc, `• ${text}`, { indent });
  doc.moveDown(0.15);
}

export function buildPdfReportPath(dealId) {
  const slug = (dealId || 'deal').replace(/[^a-z0-9-]/gi, '-');
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return path.join(REPORTS_DIR, `agent-eval-${slug}-${ts}.pdf`);
}

export function writePdfReport(payload, outPath = null) {
  const pdfPath = outPath || buildPdfReportPath(payload.deal_id);
  const pass = payload.summary?.pass;
  const judge = payload.judge || {};
  const changes = judge.what_to_change || [];
  const protect = judge.what_not_to_change || [];
  const noChangesNeeded = changes.length === 0;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'LETTER' });
    const stream = createWriteStream(pdfPath);
    doc.pipe(stream);

    // Title
    doc.fontSize(22).fillColor('#111827').text('Agent Evaluation Report', { align: 'left' });
    doc.moveDown(0.25);
    doc.fontSize(11).fillColor('#6b7280').text('Deal Intelligence Platform — end-of-demo comprehensive eval');
    doc.moveDown(0.75);

    // Summary box
    doc.fontSize(12).fillColor(pass ? '#166534' : '#b91c1c')
      .text(`Overall: ${pass ? 'PASS' : 'FAIL'}  ·  Score ${payload.overall_score ?? '—'}/100`);
    doc.fontSize(10).fillColor('#374151');
    doc.text(`Deal: ${payload.deal_id || '—'}  ·  Mode: ${payload.mode || '—'}`);
    if (payload.run) {
      doc.text(`Latest run: ${payload.run.id}  ·  Lane: ${payload.run.lane || 'live'}  ·  ${payload.run.trigger_reason || ''}`);
    }
    if (payload.total_agent_runs != null) {
      doc.text(`Agent runs in demo: ${payload.total_agent_runs}`);
    }
    doc.text(`Generated: ${payload.finished_at || new Date().toISOString()}`);
    doc.moveDown(0.5);

    // Executive assessment
    sectionHeading(doc, 'Executive summary');
    wrapText(doc, judge.overall_assessment || (pass
      ? 'The demo completed within golden routing invariants. No critical prompt regressions detected.'
      : 'One or more eval checks failed. Review recommendations below before the next demo cycle.'));
    if (judge.lane_note) {
      doc.moveDown(0.25);
      doc.fontSize(9).fillColor('#6b7280').text(`Note: ${judge.lane_note}`);
      doc.fontSize(10).fillColor('#374151');
    }

    // Judge scores
    if (judge.scores) {
      sectionHeading(doc, 'Quality scores');
      for (const [key, val] of Object.entries(judge.scores)) {
        doc.text(`${JUDGE_SCORE_LABELS[key] || key}: ${val}/100`);
      }
    }

    // Aggregate metrics
    sectionHeading(doc, 'Eval metrics');
    doc.text(`Golden scenarios: ${payload.summary?.scenarios_passed ?? 0}/${payload.summary?.scenarios ?? 0} passed`);
    doc.text(`Assertions: ${payload.summary?.assertions_passed ?? 0}/${payload.summary?.assertions ?? 0} passed`);
    if (payload.pipeline) {
      doc.text(`Pipeline score: ${payload.pipeline.overall_score ?? 0}% (${payload.pipeline.pass ? 'pass' : 'fail'})`);
    }

    // Run history
    if (payload.agent_run_history?.length) {
      sectionHeading(doc, 'Agent run history');
      for (const r of payload.agent_run_history) {
        bullet(doc, `${r.lane || 'live'} · ${r.trigger || r.run_id} — pipeline ${r.pipeline_score ?? '—'}% · goldens ${r.golden_pass ? 'pass' : 'fail'}`);
      }
    }

    // Dimensions
    if (payload.pipeline?.dimensions) {
      sectionHeading(doc, 'Pipeline dimensions');
      for (const [key, dim] of Object.entries(payload.pipeline.dimensions)) {
        doc.text(`${DIMENSION_LABELS[key] || key}: ${dim.score}% (${dim.passed}/${dim.total} checks)`);
      }
    }

    // Golden scenarios
    sectionHeading(doc, 'Golden scenarios');
    for (const s of payload.scenarios || []) {
      const status = s.summary?.pass ? 'PASS' : 'FAIL';
      bullet(doc, `[${status}] ${s.scenario_id} — ${s.summary?.passed}/${s.summary?.total} assertions`);
      if (s.description) {
        doc.fontSize(9).fillColor('#6b7280').text(`   ${s.description}`, { indent: 12 });
        doc.fontSize(10).fillColor('#374151');
      }
      const failed = (s.assertions || []).filter((a) => !a.pass);
      for (const a of failed.slice(0, 5)) {
        doc.fontSize(9).fillColor('#b91c1c').text(`   ✗ ${a.id}: ${a.message}`, { indent: 12 });
        doc.fontSize(10).fillColor('#374151');
      }
    }

    // Failed pipeline checks
    const failedChecks = (payload.pipeline?.checks || []).filter((c) => !c.pass);
    if (failedChecks.length) {
      sectionHeading(doc, 'Failed pipeline checks');
      for (const c of failedChecks) {
        bullet(doc, `${c.id} (${DIMENSION_LABELS[c.dimension] || c.dimension}): ${c.message}`);
      }
    }

    // Recommendations
    sectionHeading(doc, 'Recommendations');
    if (noChangesNeeded) {
      doc.fillColor('#166534').text('No prompt or pipeline changes recommended.');
      doc.fillColor('#374151');
      wrapText(doc, judge.no_changes_reason
        || 'Golden routing invariants passed and no actionable failures remain after accounting for retro-lane limitations. Continue monitoring on the next demo run.');
    } else {
      doc.text(`${changes.length} recommended change(s):`);
      doc.moveDown(0.25);
      for (const item of changes) {
        doc.fontSize(10).fillColor('#b45309').text(`[${(item.priority || 'medium').toUpperCase()}] ${item.area}`);
        doc.fontSize(10).fillColor('#374151');
        wrapText(doc, item.reason, { indent: 12 });
        wrapText(doc, `Action: ${item.suggested_action}`, { indent: 12 });
        doc.moveDown(0.25);
      }
    }

    // Protect list
    if (protect.length) {
      sectionHeading(doc, 'Do not change (working well)');
      for (const item of protect) {
        bullet(doc, `${item.area}: ${item.reason}`);
      }
    }

    // Strengths / weaknesses from judge
    if (judge.strengths?.length) {
      sectionHeading(doc, 'Strengths');
      for (const s of judge.strengths) bullet(doc, s);
    }
    if (judge.weaknesses?.length) {
      sectionHeading(doc, 'Weaknesses');
      for (const w of judge.weaknesses) bullet(doc, w);
    }

    doc.moveDown(1);
    doc.fontSize(8).fillColor('#9ca3af').text(
      `Model: ${judge.model || 'eval_judge (strong tier)'}  ·  Report also saved as JSON in reports/`,
      { align: 'center' },
    );

    doc.end();
    stream.on('finish', () => resolve(pdfPath));
    stream.on('error', reject);
  });
}
