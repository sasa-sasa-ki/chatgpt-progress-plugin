import test from "node:test";
import assert from "node:assert/strict";
import { MemoryProgressStore } from "./store.js";
import type { WorkflowCommand } from "../shared/workflow.js";
const fixture=()=>{
  const store=new MemoryProgressStore();
  const run=store.startPlanned({runId:crypto.randomUUID(),title:"A",goal:"test",plan:[{id:"a",title:"Inspect",weight:20},{id:"b",title:"Build",weight:80}]});
  const command=(action:WorkflowCommand["action"],extra:Partial<WorkflowCommand>={})=>{
    const w=store.current(run.id)!.workflow!;
    return {requestId:crypto.randomUUID(),revision:w.revision,lease:w.lease,action,summary:action,...extra};
  };
  return {store,run,command};
};
test("weighted stages, exact next action, evidence and no skipping",()=>{
  const {store,run,command}=fixture();
  assert.equal(run.next,"Inspect：開始");
  assert.throws(()=>store.step(run.id,command("begin",{stageId:"b",nextAction:"skip"})),/next planned/);
  const started=store.step(run.id,command("begin",{stageId:"a",nextAction:"Inspect source"}));
  assert.equal(started.next,"Inspect source");
  assert.throws(()=>store.step(run.id,command("complete",{stageId:"a"})),/evidence/);
  const done=store.step(run.id,command("complete",{stageId:"a",evidence:"readback"}));
  assert.equal(done.percent,20);assert.equal(done.next,"Build：開始");
  store.step(run.id,command("begin",{stageId:"b",nextAction:"build"}));
  const finished=store.step(run.id,command("complete",{stageId:"b",evidence:"test receipt"}));
  assert.equal(finished.status,"completed");assert.equal(finished.percent,100);
});
test("instruction arrival invalidates revision, blocks progress and persists ACK",()=>{
  const {store,run,command}=fixture();
  const stale=command("begin",{stageId:"a",nextAction:"inspect"});
  const item=store.submitInstruction(run.id,"instruction-id","Change the plan");
  assert.throws(()=>store.step(run.id,stale),/Stale revision/);
  assert.throws(()=>store.step(run.id,command("begin",{stageId:"a",nextAction:"inspect"})),/pending instructions/);
  assert.throws(()=>store.step(run.id,command("ack",{instructionId:item.id,instructionStatus:"applied",evidence:"done"})),/Invalid instruction/);
  store.step(run.id,command("ack",{instructionId:item.id,instructionStatus:"received"}));
  assert.throws(()=>store.step(run.id,command("ack",{instructionId:item.id,instructionStatus:"applied"})),/evidence/);
  store.step(run.id,command("ack",{instructionId:item.id,instructionStatus:"applied",evidence:"plan reconciled"}));
  assert.equal(store.instructions(run.id)[0].status,"applied");
  assert.equal(store.submitInstruction(run.id,"instruction-id","Change the plan").id,item.id);
  store.step(run.id,command("begin",{stageId:"a",nextAction:"inspect"}));
});
test("pause, crash restore, explicit takeover, stale owner and retry",()=>{
  const {store,run,command}=fixture();
  const begin=command("begin",{stageId:"a",nextAction:"inspect"});
  store.step(run.id,begin);
  store.markPersisted();
  store.step(run.id,begin);assert.equal(store.hasChanges,false);
  assert.throws(()=>store.step(run.id,{...begin,summary:"different"}),/Conflicting requestId/);
  const paused=store.step(run.id,command("pause",{nextAction:"check receipt",context:"repo HEAD observed"}));
  const restored=new MemoryProgressStore(50,500,store.snapshot());
  assert.equal(restored.current(run.id)?.workflow?.checkpoint?.nextAction,"check receipt");
  const takeover=command("resume",{lease:undefined,evidence:"git and receipt reconciled",nextAction:"inspect"});
  const resumed=restored.step(run.id,takeover);
  assert.notEqual(resumed.workflow?.lease,paused.workflow?.lease);
  assert.throws(()=>restored.step(run.id,begin),/Stale receipt/);
  assert.throws(()=>restored.step(run.id,{...command("record"),revision:resumed.workflow!.revision}),/Stale lease/);
  restored.markPersisted();restored.step(run.id,takeover);assert.equal(restored.hasChanges,false);
});
test("replan retains completed and active stages; process gate blocks uncertain completion",()=>{
  const {store,run,command}=fixture();
  store.step(run.id,command("begin",{stageId:"a",nextAction:"inspect"}));
  store.step(run.id,command("record",{process:{requestId:"p1",taskId:"t1",state:"running"}}));
  assert.throws(()=>store.step(run.id,command("complete",{stageId:"a",evidence:"done"})),/outstanding/);
  store.step(run.id,command("record",{process:{requestId:"p1",state:"completed"},evidence:"receipt"}));
  store.step(run.id,command("complete",{stageId:"a",evidence:"done"}));
  const replanned=store.step(run.id,command("replan",{evidence:"scope change",plan:[{id:"c",title:"Test",weight:20}]}));
  assert.equal(replanned.percent,50);assert.equal(replanned.next,"Test：開始");
  assert.equal(replanned.workflow?.processes[0].taskId,"t1");
  assert.throws(()=>store.append(run.id,{kind:"phase",summary:"legacy bypass",percent:100}),/Planned run/);
});
test("active run is not evicted when legacy capacity is reached",()=>{
  const s=new MemoryProgressStore(1);
  const a=s.start({title:"A"});s.start({title:"B"});
  assert.equal(s.current(a.id)?.title,"A");
});
