import { store } from '../data/store.js';

/**
 * Sends raw meeting notes / transcripts to the backend to generate and save
 * a new relationship graph in SQLite.
 * 
 * @param {string} rawNotes 
 * @returns {object} The parsed graph data
 */
export async function buildGraphFromRawData(rawNotes) {
  try {
    const dealId = store.activeDealId;
    console.log(`Graph Builder Client: Sending notes for deal ${dealId} to backend...`);

    const response = await fetch(`/api/deals/${dealId}/graph/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ rawNotes })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Server returned error ${response.status}: ${errText}`);
    }

    const result = await response.json();
    if (!result.success || !result.graph) {
      throw new Error('Server failed to generate a valid graph.');
    }

    // Load updated contacts/edges from database
    await store.load();

    return result.graph;
  } catch (err) {
    console.error("Graph Builder Client: Failed generating graph:", err);
    throw err;
  }
}
