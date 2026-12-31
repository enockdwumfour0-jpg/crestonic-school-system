// Turns a backup file into SQL that puts missing rows back.
//   node supabase/restore.mjs backup.json.gz > restore.sql
//   node supabase/restore.mjs backup.json.gz students fees > restore.sql   (only those tables)
// Existing rows are left alone. The tables must already exist. Backups hold private
// data: never commit one or the SQL made from it.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const [file, ...only] = process.argv.slice(2);
if (!file) { console.error('Usage: node supabase/restore.mjs <backup.json.gz> [table ...]'); process.exit(1); }
const raw = readFileSync(file);
const { created_at, tables } = JSON.parse(raw[0] === 0x1f ? gunzipSync(raw) : raw);

const missing = only.filter((t) => !(t in tables));
if (missing.length) { console.error('Not in this backup: ' + missing.join(', ')); process.exit(1); }

console.log(`-- Restore from the backup taken ${created_at}`);
console.log('begin;');
console.log('-- Skips triggers and foreign key checks while rows go back in any order.');
console.log('set local session_replication_role = replica;');
for (const [name, rows] of Object.entries(tables)) {
  if ((only.length && !only.includes(name)) || !rows.length) continue;
  const table = `public."${name.replaceAll('"', '""')}"`;
  const data = JSON.stringify(rows);
  let tag = '$r$';
  for (let i = 0; data.includes(tag); i++) tag = `$r${i}$`;
  console.log(`insert into ${table} select * from jsonb_populate_recordset(null::${table}, ${tag}${data}${tag}) on conflict do nothing;`);
}
console.log('commit;');
