import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPORTS_DIR = path.resolve(__dirname, '../../reports');

function formatAssertionLine(a) {
  const icon = a.pass ? 'PASS' : 'FAIL';
  return `- [${icon}] **${a.id}** (${a.agent || a.scope || 'n/a'}): ${a.message}`;
}

export function buildReportPayload({ mode, results, startedAt, finishedAt }) {
  const totalAssertions = results.reduce((n, r) => n + r.summary.total, 0);
  const passedAssertions = results.reduce((n, r) => n + r.summary.passed, 0);
  const failedAssertions = results.reduce((n, r) => n + r.summary.failed, 0);
  const scenariosPassed = results.filter((r) => r.summary.pass).length;
  const scenariosFailed = results.filter((r) => !r.summary.pass).length;

  return {
    mode,
    started_at: startedAt,
    finished_at: finishedAt,
    summary: {
      scenarios: results.length,
      scenarios_passed: scenariosPassed,
      scenarios_failed: scenariosFailed,
      assertions: totalAssertions,
      assertions_passed: passedAssertions,
      assertions_failed: failedAssertions,
      pass: scenariosFailed === 0 && failedAssertions === 0,
    },
    scenarios: results,
  };
}

export function writeReports(payload) {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const mdPath = path.join(REPORTS_DIR, `agent-eval-${ts}.md`);
  const latestJsonPath = path.join(REPORTS_DIR, 'agent-eval-latest.json');

  const lines = [
    '# Agent Eval Report',
    '',
    `- **Mode:** ${payload.mode}`,
    `- **Started:** ${payload.started_at}`,
    `- **Finished:** ${payload.finished_at}`,
    `- **Scenarios:** ${payload.summary.scenarios_passed}/${payload.summary.scenarios} passed`,
    `- **Assertions:** ${payload.summary.assertions_passed}/${payload.summary.assertions} passed`,
    `- **Overall:** ${payload.summary.pass ? 'PASS' : 'FAIL'}`,
    '',
  ];

  if (payload.pipeline) {
    lines.push('## Pipeline dimensions');
    lines.push('');
    lines.push(`- **Overall pipeline score:** ${payload.pipeline.overall_score}%`);
    for (const [dim, data] of Object.entries(payload.pipeline.dimensions || {})) {
      lines.push(`- **${dim.replace(/_/g, ' ')}:** ${data.score}% (${data.passed}/${data.total})`);
    }
    lines.push('');
    for (const check of payload.pipeline.checks || []) {
      const icon = check.pass ? 'PASS' : 'FAIL';
      lines.push(`- [${icon}] **${check.id}** (${check.dimension}): ${check.message}`);
    }
    lines.push('');
  }

  lines.push('## Scenario results');
  lines.push('');

  for (const scenario of payload.scenarios) {
    lines.push(`### ${scenario.scenario_id} (${scenario.source})`);
    lines.push('');
    lines.push(scenario.description);
    lines.push('');
    lines.push(`Fixture: \`${scenario.fixture_file}\` — ${scenario.summary.passed}/${scenario.summary.total} assertions passed`);
    if (scenario.prepared_draft?.to) {
      lines.push(`Prepared draft.to: **${scenario.prepared_draft.to}**`);
    }
    lines.push('');
    for (const a of scenario.assertions) {
      lines.push(formatAssertionLine(a));
    }
    lines.push('');
  }

  if (payload.summary.assertions_failed > 0) {
    lines.push('## Failed assertions (prompt hints)');
    lines.push('');
    lines.push('| Assertion | Agent / scope | Prompt file hint |');
    lines.push('|-----------|---------------|------------------|');
    const hints = {
      slippage_detector: '`server/llm/langgraph-prompts.js` → slippage / referee prompts',
      rep_action_auditor: '`server/llm/langgraph-prompts.js` → rep audit section in referee',
      calibration_critic: '`server/llm/langgraph-prompts.js` → CALIBRATION_CRITIC',
      feedback_composer: '`server/llm/langgraph-prompts.js` → FEEDBACK_COMPOSER',
      grounding: '`server/lib/stakeholder-grounding.js` → preparePrimaryDraft routing',
    };
    for (const scenario of payload.scenarios) {
      for (const a of scenario.assertions.filter((x) => !x.pass)) {
        const hint = hints[a.agent] || hints[a.scope] || hints.grounding;
        lines.push(`| ${a.id} | ${a.agent || a.scope} | ${hint} |`);
      }
    }
    lines.push('');
  }

  if (payload.judge) {
    lines.push('## Eval judge verdict');
    lines.push('');
    lines.push(`**Model:** ${payload.judge.model || 'eval_judge (strong tier)'}`);
    lines.push('');
    lines.push(payload.judge.overall_assessment || '');
    lines.push('');
    if (payload.judge.scores) {
      lines.push('### Judge scores');
      for (const [k, v] of Object.entries(payload.judge.scores)) {
        lines.push(`- **${k.replace(/_/g, ' ')}:** ${v}`);
      }
      lines.push('');
    }
    if (payload.judge.lane_note) {
      lines.push(`> ${payload.judge.lane_note}`);
      lines.push('');
    }
    if (payload.judge.what_to_change?.length) {
      lines.push('### What to change');
      for (const item of payload.judge.what_to_change) {
        lines.push(`- **[${item.priority || 'medium'}] ${item.area}:** ${item.reason}`);
        lines.push(`  - Action: ${item.suggested_action}`);
      }
      lines.push('');
    }
    if (payload.judge.what_not_to_change?.length) {
      lines.push('### What NOT to change');
      for (const item of payload.judge.what_not_to_change) {
        lines.push(`- **${item.area}:** ${item.reason}`);
      }
      lines.push('');
    }
  }

  writeFileSync(mdPath, `${lines.join('\n')}\n`, 'utf-8');
  writeFileSync(latestJsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');

  return { mdPath, latestJsonPath };
}
