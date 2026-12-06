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
