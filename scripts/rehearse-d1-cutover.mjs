// Isolated, local workerd integration rehearsal. No remote bindings or real records.
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
const require=createRequire(import.meta.url);
const root=resolve(".wrangler","rehearsal-"+crypto.randomUUID());
mkdirSync(root,{recursive:true});
const out=resolve(root,"bundle");
const build=spawnSync(process.execPath,[require.resolve("wrangler"),"deploy","--dry-run","--outdir",out,"--config","wrangler.jsonc"],{stdio:"pipe",encoding:"utf8",env:{...process.env,WRANGLER_SEND_METRICS:"false"}});
if(build.status!==0)throw Error("Dry-run bundle failed: "+build.stderr);
const entry=resolve(out,readdirSync(out).find(n=>n.endsWith(".js")));
const dbId=crypto.randomUUID();
const base={modules:[{type:"ESModule",path:entry},...readdirSync(out).filter(n=>n.endsWith(".html")).map(n=>({type:"Text",path:resolve(out,n)}))],modulesRoot:out,compatibilityDate:"2026-10-05",name:"progress-rehearsal",durableObjects:{PROGRESS_STATE:{className:"ProgressDurableObject",useSQLite:true}},durableObjectsPersist:resolve(root,"do"),d1Databases:{PROGRESS_DB:dbId},d1Persist:resolve(root,"d1")};
const opts=(mode,extra={})=>convertV4MiniflareOptions({...base,bindings:{PROGRESS_BACKEND:mode},...extra});
const mf=new Miniflare(opts("legacy"));
const schema=readFileSync("migrations/0001_progress.sql","utf8").split(";").map(s=>s.trim()).filter(Boolean);
async function client(){
  const c=new Client({name:"local-cutover-rehearsal",version:"1.0.0"});
  const t=new StreamableHTTPClientTransport(new URL("http://localhost/mcp"),{fetch:(input,init)=>mf.dispatchFetch(input instanceof Request?input.url:String(input),init)});
  await c.connect(t);return c;
}
async function call(c,name,args={}){
  const result=await c.callTool({name,arguments:args});
  if(result.isError)throw Error(name+": "+JSON.stringify(result.content));
  return result.structuredContent;
}
async function digest(runs){
  const value=JSON.stringify(runs.map(r=>[r.id,JSON.stringify(r)]).sort((a,b)=>a[0].localeCompare(b[0])));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");
}
try{
  const db=await mf.getD1Database("PROGRESS_DB");await db.batch(schema.map(s=>db.prepare(s)));
  let c=await client();
  for(let i=0;i<50;i++){
    const {run}=await call(c,"progress.start",{title:"Synthetic legacy "+i,next:"inspect",percent:5});
    if(i<47)await call(c,"progress.finish",{runId:run.id,status:"completed"});
    else {await call(c,"progress.instruction.submit",{runId:run.id,clientRequestId:crypto.randomUUID(),text:"test instruction"});await call(c,"progress.checkpoint.save",{runId:run.id,summary:"checkpoint",nextAction:"inspect"});}
  }
  const {runs:before}=await call(c,"progress.list",{limit:50});
  assert.equal(before.length,50);assert.equal(before.filter(r=>r.status==="running").length,3);
  await c.close();
  // Inject an unexpected row; migration must not mark D1 authoritative.
  await db.prepare("INSERT INTO progress_runs(id,revision,status,updated_at,payload) VALUES('unexpected',0,'running','0','{}')").run();
  await mf.setOptions(opts("migrate"));
  await assert.rejects(async()=>{const bad=await client();try{await call(bad,"progress.list",{limit:50});}finally{await bad.close();}});
  const badDb=await mf.getD1Database("PROGRESS_DB");
  assert.equal(await badDb.prepare("SELECT value FROM progress_meta WHERE key='migration'").first(),null);
  // Explicit recovery before readiness; original DO source remains intact.
  await mf.setOptions(opts("legacy-recovery"));c=await client();
  const {runs:recovered}=await call(c,"progress.list",{limit:50});assert.equal(await digest(recovered),await digest(before));await c.close();
  // Use a fresh local database after failed rehearsal, not destructive cleanup.
  const cleanId=crypto.randomUUID();const clean={d1Databases:{PROGRESS_DB:cleanId}};
  await mf.setOptions(opts("legacy",{...clean}));
  const cleanDb=await mf.getD1Database("PROGRESS_DB");await cleanDb.batch(schema.map(s=>cleanDb.prepare(s)));
  await mf.setOptions(opts("migrate",clean));c=await client();
  const {runs:after}=await call(c,"progress.list",{limit:50});assert.equal(await digest(after),await digest(before));
  const readDb=await mf.getD1Database("PROGRESS_DB");
  const meta=await readDb.prepare("SELECT value FROM progress_meta WHERE key='migration_report'").first();
  const report=JSON.parse(meta.value);assert.equal(report.count,50);assert.equal(report.sha256,await digest(before));assert.equal(report.active,3);
  await c.close();
  // D1-only runtime with no DO binding proves the steady-state path is independent.
  await mf.setOptions(opts("d1",{...clean,durableObjects:{}}));c=await client();
  const {runs:restart}=await call(c,"progress.list",{limit:50});assert.equal(await digest(restart),await digest(before));
  const id=crypto.randomUUID();const {run:planned}=await call(c,"progress.plan.start",{runId:id,title:"Synthetic v2",goal:"recovery",plan:[{id:"a",title:"Inspect",weight:100}]});
  const r=await call(c,"progress.step",{runId:id,requestId:crypto.randomUUID(),revision:planned.workflow.revision,lease:planned.workflow.lease,action:"begin",stageId:"a",summary:"start",nextAction:"verify"});
  await call(c,"progress.instruction.submit",{runId:id,clientRequestId:crypto.randomUUID(),text:"extra"});
  const synced=await call(c,"progress.sync",{runId:id,lease:r.run.workflow.lease});
  assert.equal(synced.run.instructions.length,1);
  await c.close();
  // Once ready, attempting old authority recovery is rejected.
  await mf.setOptions(opts("legacy-recovery",clean));
  await assert.rejects(async()=>{const bad=await client();try{await call(bad,"progress.list",{limit:50});}finally{await bad.close();}});
  console.log(JSON.stringify({ok:true,localWorkerd:true,count:report.count,active:report.active,sha256:report.sha256,exactMatch:true,preReadyRollback:true,postReadyRollbackRejected:true,d1WithoutDO:true,newWorkflow:true}));
}finally{await mf.dispose();}
