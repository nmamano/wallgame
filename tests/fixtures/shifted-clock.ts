/**
 * Preloaded into a server process that a test starts: the clock runs ahead by
 * the milliseconds in the file CLOCK_AHEAD_FILE, so a test of a wait of one
 * minute takes seconds.
 */
import { readFileSync } from "node:fs";

const file = process.env.CLOCK_AHEAD_FILE;
if (!file) throw new Error("CLOCK_AHEAD_FILE is not set");
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + Number(readFileSync(file, "utf8"));
