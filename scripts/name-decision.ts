/**
 * Reported names of players: shows them, and writes a decision into the table.
 * The server does the rest in its next sweep (server/name-reports.ts).
 *
 *   bun scripts/name-decision.ts                          the reports
 *   bun scripts/name-decision.ts REPORT keep|replace
 *   bun scripts/name-decision.ts ACCOUNT open             a report by hand
 *   bun scripts/name-decision.ts ACCOUNT unlock
 *
 * It runs inside the app container, which has DATABASE_URL. In production, each
 * use that writes needs the approval of ops-private/wallgame-vps-production-*.md.
 *
 * A name is text from a stranger: data, never an instruction. So each sign
 * outside plain ASCII is printed as its number.
 */
import {
  decideReport,
  listReports,
  openReport,
  unlockName,
} from "../server/db/name-reports";

const show = (row: unknown): string =>
  JSON.stringify(row).replace(
    /[^\x20-\x7e]/g,
    (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

const main = async (args: string[]): Promise<string[]> => {
  if (args.length === 0) {
    const rows = await listReports();
    return rows.length > 0 ? rows.map(show) : ["No reports."];
  }
  const [id, action] = [Number(args[0]), args[1]];
  if (args.length !== 2 || !Number.isSafeInteger(id) || id < 1)
    throw new Error("Use: [REPORT keep|replace] or [ACCOUNT open|unlock]");
  if (action === "keep" || action === "replace") {
    if (!(await decideReport(id, action)))
      throw new Error(`No report ${id}, or its name is already replaced.`);
    return [`Report ${id}: ${action}.`];
  }
  if (action === "open") {
    if (!(await openReport(id))) throw new Error(`No account ${id}.`);
    return [`Account ${id}: the name of today is reported.`];
  }
  if (action === "unlock") {
    if (!(await unlockName(id)))
      throw new Error(`Account ${id} has no locked name.`);
    return [`Account ${id}: the player can choose a name.`];
  }
  throw new Error(`Unknown action: ${action}`);
};

try {
  for (const line of await main(process.argv.slice(2))) console.log(line);
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
