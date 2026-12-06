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
