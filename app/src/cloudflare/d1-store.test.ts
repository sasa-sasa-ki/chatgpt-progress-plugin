/// <reference types="node" />
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { D1ProgressStore, importLegacySnapshot } from "./d1-store.js";
import { MemoryProgressStore } from "../server/store.js";
function fixture(){
  const sqlite=new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../../../migrations/0001_progress.sql",import.meta.url),"utf8"));
  let writes=0;
  const db={prepare(sql:string){
    const stmt=sqlite.prepare(sql);
    const build=(args:any[]):any=>({bind:(...params:any[])=>build(params),
      first:async()=>stmt.get(...args)??null,all:async()=>({results:stmt.all(...args),success:true}),
      run:async()=>{const result=stmt.run(...args);writes+=Number(result.changes);return{success:true,meta:{changes:Number(result.changes)}};}});
    return build([]);
  }} as unknown as D1Database;
  return {db,sqlite,getWrites:()=>writes};
}
test("D1 import preserves exact old run IDs, history and instruction state; repeated import does not duplicate",async()=>{
  const f=fixture();const legacy=new MemoryProgressStore();const run=legacy.start({title:"old",next:"next"});
  legacy.submitInstruction(run.id,"r1","request");
  await importLegacySnapshot(f.db,legacy.snapshot());
  const d1=new D1ProgressStore(f.db);assert.equal(JSON.stringify(await d1.current(run.id)),JSON.stringify(legacy.current(run.id)));
  const writes=f.getWrites();await importLegacySnapshot(f.db,legacy.snapshot());assert.equal(f.getWrites(),writes);
  await d1.list();await d1.instructions(run.id);assert.equal(f.getWrites(),writes);
  f.sqlite.close();
});
test("CAS rejects conflicting concurrent updates; retry after sync applies once",async()=>{
  const f=fixture();await importLegacySnapshot(f.db,[]);const a=new D1ProgressStore(f.db);const b=new D1ProgressStore(f.db);
  const run=await a.start({title:"race"});
  const result=await Promise.allSettled([a.append(run.id,{kind:"finding",summary:"a"}),b.append(run.id,{kind:"finding",summary:"b"})]);
  assert.equal(result.filter(x=>x.status==="fulfilled").length,1);
  assert.equal((await a.current(run.id))?.events.length,2);
  const instruction=await a.submitInstruction(run.id,"stable","message");const writes=f.getWrites();
  assert.equal((await b.submitInstruction(run.id,"stable","message")).id,instruction.id);
  assert.equal(f.getWrites(),writes);
  f.sqlite.close();
});
test("unexpected preexisting rows block cutover instead of dropping history",async()=>{
  const f=fixture();const d1=new D1ProgressStore(f.db);await d1.start({title:"unexpected"});
  await assert.rejects(importLegacySnapshot(f.db,[]),/Unexpected D1 rows/);
  assert.equal(f.sqlite.prepare("SELECT value FROM progress_meta WHERE key='migration'").get(),undefined);
  f.sqlite.close();
});
