export function calculateHeatScore(currentScore, sentimentScore, channel, direction) {
  // sentimentScore is from -1.0 to 1.0 (from LLM)
  // Ensure we have numbers
  let score = parseFloat(currentScore) || 5.0; // Default middle score if none
  const sent = parseFloat(sentimentScore) || 0.0;
  
  // Weight the sentiment based on channel
  let multiplier = 1.0;
  if (channel === 'meeting' || channel === 'call') {
    multiplier = 2.0; // Meetings have higher impact than emails
  } else if (channel === 'email') {
    multiplier = 1.0;
  } else if (channel === 'slack') {
    multiplier = 0.5;
  }

  // Calculate delta
  // A perfect +1.0 sentiment in a meeting adds +2.0 to heat score
  const delta = sent * multiplier;

  score += delta;

  // Cap between 0 and 10
  if (score > 10.0) score = 10.0;
  if (score < 0.0) score = 0.0;

  // Determine new status based on score
  let status = 'Neutral';
  if (score >= 8.0) {
    status = 'Champion';
  } else if (score >= 5.0) {
    status = 'Neutral';
  } else if (score >= 3.0) {
    status = 'At-risk';
  } else if (score >= 1.0) {
    status = 'Ghosting';
  } else {
    status = 'Unengaged';
  }

  // Format to 1 decimal place
  return {
    newScore: Math.round(score * 10) / 10,
    newStatus: status
  };
}
