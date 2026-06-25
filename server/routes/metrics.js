import express from 'express';
import db from '../db/database.js';

const router = express.Router();

// GET /api/metrics/llm - Get aggregated metrics for LLM API calls and costs
router.get('/llm', (req, res, next) => {
  try {
    const stats = db.prepare(`
      SELECT 
        COUNT(*) as totalCalls,
        SUM(CASE WHEN cached = 1 THEN 1 ELSE 0 END) as cachedCalls,
        SUM(cost_usd) as totalCostUsd,
        SUM(input_tokens) as totalInputTokens,
        SUM(output_tokens) as totalOutputTokens
      FROM llm_audit_log
    `).get();

    res.json({
      totalCalls: stats.totalCalls || 0,
      cachedCalls: stats.cachedCalls || 0,
      totalCostUsd: Number((stats.totalCostUsd || 0.0).toFixed(4)),
      totalInputTokens: stats.totalInputTokens || 0,
      totalOutputTokens: stats.totalOutputTokens || 0
    });
  } catch (err) {
    next(err);
  }
});

export default router;
