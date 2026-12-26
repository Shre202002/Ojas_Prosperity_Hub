// Prints the result tables of every scenario run (.sim/results/*.json) as Markdown.
import fs from 'node:fs'; import path from 'node:path';
const dir = path.join(process.cwd(), '.sim', 'results'); const esc = (v) => String(JSON.stringify(v)).replace(/\|/g, '\\|');
let out = ''; let pass = 0, fail = 0;
for (const f of fs.readdirSync(dir).sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  out += `\n### ${r.title}\n\n| ID | Test | Expected | Actual | Result |\n|---|---|---|---|---|\n`;
  for (const x of r.rows) { x.pass ? pass++ : fail++; out += `| ${x.id} | ${x.test.replace(/\|/g, '\\|')} | ${esc(x.expected)} | ${esc(x.actual)} | ${x.pass ? 'PASS' : '**FAIL**'} |\n`; }
  for (const n of r.notes) out += `\n> ${n}\n`;
}
console.log(`<!-- totals: ${pass} pass, ${fail} fail -->${out}`);
