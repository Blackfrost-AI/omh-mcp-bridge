import { open, realpath, unlink, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { isAbsolute, dirname, basename, join } from 'node:path';
const phases=new Set(['attempted','permitted','denied','transport_error','tool_error','completed','cancelled']);
const tools=new Set(['unknown','omjb_status','omjb_list_runs','omjb_run_summary','omjb_pending_reviews','omjb_compare_runs']);
const digest=s=>createHash('sha256').update(s).digest('hex');
const genesis='0'.repeat(64);
function clean(e){
  if(!e || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e.id)||!tools.has(e.tool)||!phases.has(e.phase)||typeof e.at!=='string'||!Number.isFinite(Date.parse(e.at))||new Date(e.at).toISOString()!==e.at) throw new Error('Invalid audit event');
  const event={id:e.id,tool:e.tool,phase:e.phase,at:e.at};
  if(e.args_digest!==undefined){
    if(!/^[0-9a-f]{64}$/.test(e.args_digest)) throw new Error('Invalid audit event');
    event.args_digest=e.args_digest;
  }
  return event;
}
// Canonical JSON with recursively sorted keys so identical argument sets
// always produce the same digest regardless of property insertion order.
function canonical(value){
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value!==null&&typeof value==='object')
    return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export function verifyJournal(raw){
  let previous=genesis, count=0;
  if(raw && !raw.endsWith('\n')) throw new Error('Incomplete audit journal');
  for(const line of raw.split('\n').slice(0,-1)){
    const r=JSON.parse(line);
    const body={sequence:++count,previous,event:clean(r.event)};
    const hash=digest(JSON.stringify(body));
    if(line!==JSON.stringify({...body,hash})) throw new Error('Audit integrity failure');
    previous=hash;
  }
  return {count,previous};
}
// Single trusted writer, private operator-owned directory. No external checkpoint yet.
export async function openAuditJournal(path){
  if(!isAbsolute(path)) throw new Error('Absolute audit path required');
  path=join(await realpath(dirname(path)),basename(path));
  const lockPath=path+'.writer.lock';
  const saltPath=path+'.salt';
  // Fail closed after a crash: only an operator may remove a verified stale lock.
  // Exception: when the recorded holder is provably dead (ESRCH) AND the journal
  // still verifies intact, the stale lock is cleared automatically. A live holder,
  // an unreadable PID, or a corrupted journal all keep the lock (fail closed).
  const lock=await acquireLock(path,lockPath);
  let file, state, salt;
  async function release(){
    await lock.close();
    await unlink(lockPath);
  }
  try {
    await lock.writeFile(String(process.pid)+'\n');
    await lock.sync();
    // Per-journal random salt for argument digests. Stored beside the journal
    // with owner-only permissions. This is a correlation hash, not a MAC:
    // an attacker with filesystem access can recompute digests, but the journal
    // still never contains argument CONTENTS.
    try { salt=(await readFile(saltPath,'utf8')).trim(); }
    catch(e){
      if(e.code!=='ENOENT') throw e;
      salt=randomBytes(32).toString('hex');
      const sf=await open(saltPath,'wx',0o600);
      try{ await sf.writeFile(salt+'\n'); await sf.sync(); } finally{ await sf.close(); }
    }
    if(!/^[0-9a-f]{64}$/.test(salt)) throw new Error('Invalid audit salt');
    file=await open(path,constants.O_CREAT|constants.O_RDWR|constants.O_APPEND|(constants.O_NOFOLLOW||0),0o600);
    const stat=await file.stat();
    if(!stat.isFile() || stat.nlink!==1 || (process.platform!=='win32' && (stat.mode&0o077))) throw new Error('Private audit file required');
    state=verifyJournal(await file.readFile('utf8'));
  } catch(e){try{if(file) await file.close();}finally{await release();}throw e;}
  let queue=Promise.resolve(), closed=false, failed=false;
  return Object.freeze({
    append(event){
      if(closed) return Promise.reject(new Error('Audit closed'));
      const safe=clean(event);
      const work=queue.then(async()=>{
        if(failed) throw new Error('Audit writer failed');
        const body={sequence:state.count+1,previous:state.previous,event:safe};
        const hash=digest(JSON.stringify(body));
        try{await file.appendFile(JSON.stringify({...body,hash})+'\n','utf8');await file.sync();}
        catch(e){failed=true;throw e;}
        state={count:body.sequence,previous:hash};
      });
      queue=work.catch(()=>{});
      return work;
    },
    digestArgs(args){ return digest(salt+canonical(args)); },
    async close(){if(!closed){closed=true;await queue;try{await file.close();}finally{await release();}}}
  });
}
async function acquireLock(path,lockPath){
  for(let attempt=0;;attempt++){
    try{ return await open(lockPath,'wx',0o600); }
    catch(e){
      if(e.code!=='EEXIST' || attempt>0) throw e;
      let pid=NaN;
      try{ pid=parseInt((await readFile(lockPath,'utf8')).trim(),10); }catch{}
      if(!Number.isInteger(pid)||pid<=0) throw e;
      let alive=true;
      try{ process.kill(pid,0); }
      catch(err){
        if(err.code==='ESRCH') alive=false;
        else if(err.code!=='EPERM') throw e;
      }
      if(!alive){
        let intact=false;
        try{ verifyJournal(await readFile(path,'utf8')); intact=true; }catch{}
        if(intact){ await unlink(lockPath); continue; }
      }
      throw e;
    }
  }
}
