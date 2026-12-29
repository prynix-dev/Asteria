// Manage saved wishes:  node manage.mjs list | delete <id> [<id>...] | clear
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = path.dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(process.env.DB_FILE || path.join(root, "data", "asteria.db"));
const [command, ...ids] = process.argv.slice(2);

if (command === "list") {
  for (const w of db.prepare("SELECT id, slot, name, substr(message,1,40) AS message, created_at FROM wishes ORDER BY created_at").all())
    console.log(`${w.id}  slot ${w.slot}  ${w.name}: ${w.message}  (${w.created_at})`);
} else if (command === "delete" && ids.length) {
  for (const id of ids) console.log(id, db.prepare("DELETE FROM wishes WHERE id = ?").run(id).changes ? "deleted" : "not found");
} else if (command === "clear") {
  console.log(db.prepare("DELETE FROM wishes").run().changes, "wishes deleted");
} else {
  console.log("Usage: node manage.mjs list | delete <id> [<id>...] | clear");
}
