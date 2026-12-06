import { randomUUID } from 'node:crypto';
import { connectEvidence } from './evidence-client.mjs';

// Trusted host callbacks only. Never expose these callbacks to model input.
export async function connectAuthorizedEvidence(options, {authorize, audit} = {}) {
  if (typeof authorize !== 'function' || typeof audit !== 'function') throw new Error('Authorization and audit required');
  const config = Object.freeze({...options});
  let bridge = await connectEvidence(config);
  let reconnecting;
  async function ready() {
    if (closed) throw new Error('Bridge closed');
    if (!bridge.disconnected) return bridge;
    if (!reconnecting) reconnecting = connectEvidence(config).then(async next => {
      if (closed) { await next.close(); throw new Error('Bridge closed'); }
      bridge = next;
      return next;
    }).finally(() => { reconnecting = undefined; });
    return reconnecting;
  }
  let closed = false;
  return Object.freeze({
    tools: bridge.tools,
    get pid() { return bridge.pid; },
    get disconnected() { return bridge.disconnected; },
    async call(name, args = {}) {
      if (closed) throw new Error('Bridge closed');
      const id = randomUUID();
      const known = bridge.tools.includes(name);
      const tool = known ? name : 'unknown';
      const record = (phase) => audit(Object.freeze({id,tool,phase,at:new Date().toISOString()}));
      // Capture arguments synchronously before any host callback can yield.
      const snapshot = structuredClone(args);
      await record('attempted');
      if (!snapshot || Object.getPrototypeOf(snapshot) !== Object.prototype || Object.values(snapshot).some(v => !Number.isSafeInteger(v))) {
        await record('denied');
        throw new Error('Invalid evidence arguments');
      }
      Object.freeze(snapshot);
      let permitted = false;
      try { permitted = known && (await authorize(Object.freeze({tool,arguments:snapshot}))) === true; }
      catch { permitted = false; }
      await record(permitted ? 'permitted' : 'denied');
      if (!permitted || closed) throw new Error('Evidence call denied');
      let result;
      try { const active = await ready(); if (closed) throw new Error('Bridge closed'); result = await active.call(name,snapshot); }
      catch (error) { await record('transport_error'); throw error; }
      await record(result.isError ? 'tool_error' : 'completed');
      return result;
    },
    async close() { if (!closed) { closed=true; await bridge.close(); if (reconnecting) await reconnecting.catch(()=>{}); } }
  });
}
