import { randomUUID } from 'node:crypto';
import { connectEvidence } from './evidence-client.mjs';

// Trusted host callbacks only. Never expose these callbacks to model input.
export async function connectAuthorizedEvidence(options, {authorize, audit} = {}) {
  if (typeof authorize !== 'function' || typeof audit !== 'function') throw new Error('Authorization and audit required');
  const bridge = await connectEvidence(options);
  let closed = false;
  return Object.freeze({
    tools: bridge.tools,
    async call(name, args = {}) {
      if (closed) throw new Error('Bridge closed');
      const id = randomUUID();
      const known = bridge.tools.includes(name);
      const tool = known ? name : 'unknown';
      const record = (phase) => audit(Object.freeze({id,tool,phase,at:new Date().toISOString()}));
      await record('attempted');
      // Snapshot before authorization so callers cannot mutate approved arguments.
      const snapshot = structuredClone(args);
      Object.freeze(snapshot);
      let permitted = false;
      try { permitted = known && (await authorize(Object.freeze({tool,arguments:snapshot}))) === true; }
      catch { permitted = false; }
      await record(permitted ? 'permitted' : 'denied');
      if (!permitted || closed) throw new Error('Evidence call denied');
      let result;
      try { result = await bridge.call(name,snapshot); }
      catch (error) { await record('transport_error'); throw error; }
      await record(result.isError ? 'tool_error' : 'completed');
      return result;
    },
    async close() { if (!closed) { closed=true; await bridge.close(); } }
  });
}
