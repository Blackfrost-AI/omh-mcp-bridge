import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openAuditJournal,verifyJournal} from '../src/audit-journal.mjs';
test('persistent journal serializes writes, redacts and rejects tampering',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-audit-'));
 const path=join(dir,'audit.jsonl');
 const event={id:randomUUID(),tool:'omjb_status',phase:'attempted',at:new Date().toISOString(),secret:'never-store-this'};
 try{
  let journal=await openAuditJournal(path);
  try{await Promise.all([journal.append(event),journal.append({...event,phase:'permitted'})]);}finally{await journal.close();}
  journal=await openAuditJournal(path);
  try{await journal.append({...event,phase:'completed'});}finally{await journal.close();}
  const raw=await readFile(path,'utf8');
  assert.equal(verifyJournal(raw).count,3);
  assert.ok(!raw.includes('never-store-this'));
  assert.throws(()=>verifyJournal(raw.slice(0,-1)));
  await writeFile(path,raw.replace('attempted','completed'));
  await assert.rejects(openAuditJournal(path),/integrity/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('digestArgs is canonical-order deterministic and salt persists across reopen',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-digest-'));
 const path=join(dir,'audit.jsonl');
 let journal=await openAuditJournal(path);
 let d1,d2;
 try{
  d1=journal.digestArgs({run_id:2,limit:10});
  d2=journal.digestArgs({limit:10,run_id:2});
  assert.equal(d1,d2,'key order must not change the digest');
  assert.match(d1,/^[0-9a-f]{64}$/);
  assert.notEqual(d1,journal.digestArgs({run_id:3}),'different args must differ');
 }finally{await journal.close();}
 // Salt must survive reopen so digests stay comparable across sessions.
 journal=await openAuditJournal(path);
 try{assert.equal(journal.digestArgs({run_id:2,limit:10}),d1,'salt must persist');}
 finally{await journal.close();}
 // Salt file exists, owner-only, 64 hex chars.
 const salt=await readFile(path+'.salt','utf8');
 assert.match(salt.trim(),/^[0-9a-f]{64}$/);
 const {stat}=await import('node:fs/promises');
 const s=await stat(path+'.salt');
 assert.equal(s.mode&0o777,0o600,'salt must be owner-only');
 await rm(dir,{recursive:true,force:true});
});

test('cancelled phase is accepted by the journal and verifier',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-cancelphase-'));
 const path=join(dir,'audit.jsonl');
 const journal=await openAuditJournal(path);
 try{
  await journal.append({id:randomUUID(),tool:'omjb_status',phase:'cancelled',at:new Date().toISOString()});
 }finally{await journal.close();}
 const raw=await readFile(path,'utf8');
 assert.equal(verifyJournal(raw).count,1);
 assert.ok(raw.includes('"cancelled"'));
 await rm(dir,{recursive:true,force:true});
});

test('stale lock with dead PID and intact journal auto-clears; corrupted journal stays fail-closed',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-stale-'));
 const path=join(dir,'audit.jsonl');
 const lockPath=path+'.writer.lock';
 // Build a real journal first.
 let journal=await openAuditJournal(path);
 try{await journal.append({id:randomUUID(),tool:'omjb_status',phase:'attempted',at:new Date().toISOString()});}
 finally{await journal.close();}
 // Plant a lock claiming a dead PID (999999 is beyond any real process here).
 const {writeFile}=await import('node:fs/promises');
 await writeFile(lockPath,'999999\n');
 // Dead holder + intact journal => auto-clear and succeed.
 journal=await openAuditJournal(path);
 try{await journal.append({id:randomUUID(),tool:'omjb_status',phase:'completed',at:new Date().toISOString()});}
 finally{await journal.close();}
 assert.equal(verifyJournal(await readFile(path,'utf8')).count,2);
 // Now corrupt the journal AND plant the dead lock => must stay fail-closed.
 const raw=await readFile(path,'utf8');
 await writeFile(path,raw.replace('"attempted"','"attempted-tampered"'));
 await writeFile(lockPath,'999999\n');
 await assert.rejects(openAuditJournal(path),{code:'EEXIST'});
 await rm(dir,{recursive:true,force:true});
});

test('exclusive writer lock blocks other processes and permits clean reopen',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'omh-lock-'));
 const path=join(dir,'audit.jsonl');
 try{
  const journal=await openAuditJournal(path);
  try{
   await assert.rejects(openAuditJournal(path),{code:'EEXIST'});
   const {execFileSync}=await import('node:child_process');
   const moduleURL=new URL('../src/audit-journal.mjs',import.meta.url).href;
   const result=execFileSync(process.execPath,['--input-type=module','-e',
    'import {openAuditJournal} from '+JSON.stringify(moduleURL)+'; try {const j=await openAuditJournal(process.argv[1]);await j.close();process.exit(2)} catch(e){if(e.code!=="EEXIST")throw e;console.log("locked")}',path],{encoding:'utf8'});
   assert.equal(result.trim(),'locked');
  }finally{await journal.close();}
  const next=await openAuditJournal(path);
  await next.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});
