import {connectAuthorizedEvidence} from './authorized-evidence.mjs';
import {openAuditJournal} from './audit-journal.mjs';

// Trusted desktop host only; auditPath must be distinct from evidence storage.
export async function connectDesktopBridge(options,{authorize,auditPath}={}){
  if(typeof authorize!=='function') throw new Error('Authorization required');
  const journal=await openAuditJournal(auditPath);
  let bridge;
  try{bridge=await connectAuthorizedEvidence(options,{authorize,audit:e=>journal.append(e)});}
  catch(e){await journal.close();throw e;}
  let closing, closed=false;
  const pending=new Set();
  return Object.freeze({
    tools:bridge.tools,
    get pid(){return bridge.pid;},
    get disconnected(){return bridge.disconnected;},
    async call(name,args={}){
      if(closed) throw new Error('Bridge closed');
      const work=bridge.call(name,args);
      pending.add(work);
      try{return await work;}finally{pending.delete(work);}
    },
    close(){
      if(!closing){
        closed=true;
        closing=(async()=>{try{await bridge.close();}finally{await Promise.allSettled([...pending]);await journal.close();}})();
      }
      return closing;
    }
  });
}
