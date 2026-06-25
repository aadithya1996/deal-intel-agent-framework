import { store } from '../data/store.js';

/**
 * Checks if the backend has a valid OpenAI API key loaded.
 * Reads the reactive health check result from the store.
 * 
 * @returns {boolean}
 */
export function isOpenAiKeySet() {
  return store.openAiKeySet || false;
}

/**
 * Fallback client-side llmCall in case of legacy imports.
 * Delegates to the server-side agents via fetch or logs warning.
 */
export async function llmCall() {
  console.warn("Client-side llmCall invoked. Offloading to server-side agents is preferred.");
  return "";
}
