import type { ProgressRun } from "../shared/types.js";
import type { WorkflowCommand } from "../shared/workflow.js";
import { MemoryProgressStore, type AppendEventInput, type PlannedRunInput, type ProgressStore, type StartRunInput } from "../server/store.js";

type Row = { id: string; revision: number; payload: string };
const encode = (run: ProgressRun): string => {
  const value = JSON.stringify(run);
  // D1 has a 2 MB row ceiling. Do not silently drop any old history.
  if (new TextEncoder().encode(value).byteLength > 1_800_000) throw new Error("Run exceeds D1 snapshot limit; archive before migration");
  return value;
};
const decode = (row: Row): ProgressRun => {
  const run = JSON.parse(row.payload) as ProgressRun;
  if (run.id !== row.id) throw new Error("Stored run identity mismatch");
  return run;
};

/** D1 is the sole writable authority after explicit migration. One CAS per changed run.
 * Never retry an unknown write, and never return success before commit/readback.
 */
export class D1ProgressStore implements ProgressStore {
  constructor(private readonly db: D1Database) {}
  private async row(id: string) {
    return this.db.prepare("SELECT id, revision, payload FROM progress_runs WHERE id=?").bind(id).first<Row>();
  }
  private async insert(run: ProgressRun) {
    const result = await this.db.prepare("INSERT INTO progress_runs(id,revision,status,updated_at,payload) VALUES(?,0,?,?,?) ON CONFLICT(id) DO NOTHING")
      .bind(run.id,run.status,run.updatedAt,encode(run)).run();
    if (!result.success || result.meta.changes !== 1) throw new Error("Run creation conflict; restore by runId");
    return run;
  }
  private async mutate<T>(id: string, action: (store: MemoryProgressStore) => T): Promise<T> {
    const row = await this.row(id);
    if (!row) throw new Error("Unknown progress run");
    const memory = new MemoryProgressStore(50,500,[decode(row)]);
    const value = action(memory);
    if (!memory.hasChanges) return value;
    const run = memory.current(id)!;
    const result = await this.db.prepare("UPDATE progress_runs SET revision=revision+1,status=?,updated_at=?,payload=? WHERE id=? AND revision=?")
      .bind(run.status,run.updatedAt,encode(run),id,row.revision).run();
    if (!result.success || result.meta.changes !== 1) throw new Error("Concurrent progress update; sync before retry");
    return value;
  }
  async start(input: StartRunInput) { return this.insert(new MemoryProgressStore().start(input)); }
  async startPlanned(input: PlannedRunInput) {
    const existing = await this.row(input.runId);
    if (existing) return new MemoryProgressStore(50,500,[decode(existing)]).startPlanned(input);
    return this.insert(new MemoryProgressStore().startPlanned(input));
  }
  async step(id: string,input: WorkflowCommand) { return this.mutate(id,s=>s.step(id,input)); }
  async append(id:string,input:AppendEventInput) { return this.mutate(id,s=>s.append(id,input)); }
  async current(id?:string) {
    const row = id ? await this.row(id) : await this.db.prepare("SELECT id,revision,payload FROM progress_runs ORDER BY updated_at DESC,id LIMIT 1").first<Row>();
    return row ? decode(row) : null;
  }
  async listResumable(query="",limit=20) {
    const q=query.toLowerCase();
    const result=await this.db.prepare("SELECT id,revision,payload FROM progress_runs WHERE status='running' AND (?='' OR instr(lower(json_extract(payload,'$.title')),?)>0 OR instr(lower(json_extract(payload,'$.workflow.goal')),?)>0 OR instr(lower(json_extract(payload,'$.workflow.sessionRef')),?)>0) ORDER BY updated_at DESC,id LIMIT ?").bind(q,q,q,q,Math.max(1,Math.min(50,limit))).all<Row>();
    return result.results.map(decode);
  }
  async list(limit=20) {
    const result = await this.db.prepare("SELECT id,revision,payload FROM progress_runs ORDER BY updated_at DESC,id LIMIT ?").bind(Math.max(1,Math.min(50,limit))).all<Row>();
    return result.results.map(decode);
  }
  async finish(id:string,input:Parameters<MemoryProgressStore["finish"]>[1]) { return this.mutate(id,s=>s.finish(id,input)); }
  async submitInstruction(id:string,requestId:string,text:string) { return this.mutate(id,s=>s.submitInstruction(id,requestId,text)); }
  async instructions(id:string) { const run=await this.current(id);if(!run)throw new Error("Unknown run");return run.instructions??[]; }
  async acknowledgeInstruction(id:string,instructionId:string,status:Parameters<MemoryProgressStore["acknowledgeInstruction"]>[2],note?:string) { return this.mutate(id,s=>s.acknowledgeInstruction(id,instructionId,status,note)); }
  async saveCheckpoint(id:string,input:Parameters<MemoryProgressStore["saveCheckpoint"]>[1]) { return this.mutate(id,s=>s.saveCheckpoint(id,input)); }
  async checkpoints(id:string) {const run=await this.current(id);if(!run)throw new Error("Unknown run");return run.checkpoints??[];}
}

/** Idempotent offline import; caller has frozen legacy writer. Never overwrite
 * a changed D1 run. Verify every byte before publishing readiness marker.
 */
export function validateLegacySnapshot(runs:ProgressRun[]) {
  if(new Set(runs.map(r=>r.id)).size!==runs.length) throw new Error("Duplicate legacy ID");
  return runs.map(run=>({run,payload:encode(run)}));
}
export async function importLegacySnapshot(db:D1Database,runs:ProgressRun[]):Promise<void>{
  const values=validateLegacySnapshot(runs);
  const ready=await db.prepare("SELECT value FROM progress_meta WHERE key='migration'").first<{value:string}>();
  if(ready?.value==="ready") return;
  // Verify all source payloads and unexpected rows before marking the database writable.
  for(const {run,payload} of values){
    await db.prepare("INSERT INTO progress_runs(id,revision,status,updated_at,payload) VALUES(?,0,?,?,?) ON CONFLICT(id) DO NOTHING").bind(run.id,run.status,run.updatedAt,payload).run();
    const row=await db.prepare("SELECT revision,payload FROM progress_runs WHERE id=?").bind(run.id).first<{revision:number,payload:string}>();
    if(!row||row.revision!==0||row.payload!==payload)throw new Error("Legacy import mismatch; cutover blocked");
  }
  const count=await db.prepare("SELECT count(*) AS n FROM progress_runs").first<{n:number}>();
  if(count?.n!==values.length)throw new Error("Unexpected D1 rows; cutover blocked");
  const digestInput = JSON.stringify(values.map(({run,payload})=>[run.id,payload]).sort((a,b)=>a[0].localeCompare(b[0])));
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(digestInput))),b=>b.toString(16).padStart(2,"0")).join("");
  const report=JSON.stringify({count:values.length,sha256:digest,active:runs.filter(run=>run.status==="running").length,verifiedAt:new Date().toISOString()});
  await db.prepare("INSERT INTO progress_meta(key,value) VALUES('migration_report',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(report).run();
  await db.prepare("INSERT INTO progress_meta(key,value) VALUES('migration','ready') ON CONFLICT(key) DO NOTHING").run();
}
