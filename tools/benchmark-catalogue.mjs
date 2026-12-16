// All benchmark data is synthetic. There is no network or live database access.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { upgrade } from "../deploy/sqlite/schema.mjs";

const db = new DatabaseSync(":memory:");
upgrade(db, { initialize: true });
const count = 1500;
const matrix = [
  ["sections","lessonId",10,"sort"],
  ["roles","lessonId",15,"sort"],
  ["venues","lessonId",2,"sort"],
  ["assets","resourceId",5,"sort"],
  ["externalVideos","contentId",8]
];
const bytes = () => db.prepare("PRAGMA page_count").get().page_count * db.prepare("PRAGMA page_size").get().page_size;
function populate(first, last) {
  db.exec("BEGIN");
  for (const [table,key,n,order] of matrix) {
    const insert = db.prepare(`INSERT INTO ${table}(id,churchId,${key}${order?",sort":""}) VALUES (?, 'church', ?${order?",?":""})`);
    for (let i=first; i<last; ++i) {
      for (let j=0; j<n; ++j) insert.run("row"+i+"_"+j,"key"+i,...(order?[j]:[]));
    }
  }
  db.exec("COMMIT");
}
function measure() {
  const stats = {};
  let total = 0;
  for (const [table,key,n,order] of matrix) {
    const sql = `SELECT * FROM ${table} WHERE ${key}=?${table === "assets"?" AND churchId='church'":""}${order?" ORDER BY sort":""}`;
    const plan = db.prepare("EXPLAIN QUERY PLAN "+sql).all("key1").map(r=>r.detail).join(", ");
    const stmt = db.prepare(sql);
    const ms=[];
    for (let i=0; i<120; ++i) {
      const start = performance.now();
      const rows=stmt.all("key"+((i*13)%count));
      ms.push(performance.now()-start);
      assert.equal(rows.length,n);
    }
    const median=ms.sort((a,b)=>a-b)[60];
    total+=median;
    stats[table]={plan, medMs:median.toFixed(3)};
  }
  console.table(stats);
  console.log("Sum of medians",total.toFixed(3),"ms", "data bytes",bytes());
}
populate(0,count);
console.log("Current schema");
measure();
db.exec("BEGIN");
for (const [table,key,,order] of matrix) {
  db.exec(`CREATE INDEX candidate_${table} ON ${table}(${key}${order?",sort":""})`);
}
db.exec("COMMIT");
console.log("Candidate indexes");
measure();
db.close();
