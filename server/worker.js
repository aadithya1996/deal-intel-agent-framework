import db from './db/database.js';
import { runSentimentAgent } from './agents/sentiment.js';
import { calculateHeatScore } from './scoring-engine.js';
import { EventEmitter } from 'events';

export const workerEvents = new EventEmitter();

let isRunning = false;

export async function startWorker() {
  setInterval(async () => {
    if (isRunning) return;
    isRunning = true;

    try {
      // Find all pending communications
      const pending = db.prepare('SELECT id, deal_id, contact_id, channel, direction FROM communications WHERE llm_analyzed = 0').all();
      
      for (const comm of pending) {
        console.log(`Worker: Processing communication ${comm.id} for contact ${comm.contact_id}`);
        
        // 1. Run LLM Extraction (updates communications table)
        const llmResult = await runSentimentAgent(comm.deal_id, comm.id);
        
        // 2. Fetch Contact
        const contact = db.prepare('SELECT heat_score FROM contacts WHERE id = ?').get(comm.contact_id);
        if (contact) {
          // 3. Calculate New Heat Score
          const { newScore, newStatus } = calculateHeatScore(
            contact.heat_score, 
            llmResult.sentimentScore, 
            comm.channel, 
            comm.direction
          );

          // 4. Update Contact
          const update = db.prepare(`
            UPDATE contacts
            SET heat_score = ?, status = ?, updated_at = ?
            WHERE id = ?
          `);
          update.run(newScore, newStatus, new Date().toISOString(), comm.contact_id);
          
          console.log(`Worker: Contact ${comm.contact_id} updated. New Score: ${newScore}, Status: ${newStatus}`);
          
          // 5. Emit Event for SSE
          workerEvents.emit('graphUpdated', {
            dealId: comm.deal_id,
            contactId: comm.contact_id,
            newScore,
            newStatus,
            sentiment: llmResult.sentiment,
            waitingOn: llmResult.waitingOn,
            message: `Processed ${comm.channel} notes: Sentiment is ${llmResult.sentiment}`
          });
        }
      }
    } catch (err) {
      console.error('Worker error:', err);
    } finally {
      isRunning = false;
    }
  }, 5000); // run every 5 seconds
}
