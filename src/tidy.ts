// Tidy and Move to docs: instruction texts adapted from OpenChamber
// (packages/ui/src/lib/magicPrompts.ts, MIT, (c) Bohdan Triapitsyn).
// Changed: the tool name, the action references, scope "global" -> "user",
// the index-size sentence and the no-argument intro of Move to docs.

import type { MemoryEntry, Scope } from "./store.ts"

export const TIDY_VISIBLE =
  "Tidy up my memory: drop what is outdated, merge duplicates, and fix what has changed."
export const TO_DOCS_VISIBLE = "Move these memory entries into the project's agent docs."

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

export function formatEntry(entry: MemoryEntry, scope: Scope): string {
  const meta =
    `memoryId: ${entry.memoryId} | scope: ${scope} | type: ${entry.type}` +
    ` | created ${day(entry.createdAt)} | updated ${day(entry.updatedAt)}` +
    (entry.flagged ? " | flagged" : "")
  return `#### ${entry.title}\n${meta}\n\n${entry.body}`
}

export function formatMemory(memory: { user: MemoryEntry[]; project: MemoryEntry[] }): string {
  const section = (heading: string, entries: MemoryEntry[], scope: Scope): string =>
    `### ${heading} (scope: ${scope})\n\n` +
    (entries.length === 0 ? "No entries." : entries.map((e) => formatEntry(e, scope)).join("\n\n"))
  return [section("About the user", memory.user, "user"), section("About this project", memory.project, "project")].join(
    "\n\n",
  )
}

export function tidyInstructions(t: string, maxLength: number, entries: string): string {
  return `You are tidying up the memory you keep through the ${t} tool. Agents save entries as they work and rarely revisit them, while the code and the decisions behind them keep moving. Your job is to bring the store back in line with what is true now. Every stored entry is listed in full below, so you do not need ${t} actions "read" or "list".

During this session, save no new memories: you only restructure what is already stored, whatever the usual memory rules say. The one save allowed is moving an entry to its right scope.

1. Go through every entry. For project entries, check the files, flags, commands, routes and decisions they name against the project: the code, git history, docs, instructions and skills, plans and notes, and whatever else you can reach, such as issues and linked trackers. A reference to something that is gone is a sign the entry is stale, not proof: a decision can outlive renamed code.

2. Decide what changes. The first test for every entry: would an agent that reads the relevant code, docs and skills learn everything this entry says, including why it is so and whether it may be changed? If yes, the entry only duplicates the project and drifts from it over time: delete it. Where the entry and a doc or skill disagree, the doc or skill is current. Who wrote an entry does not protect it: the user's own corrections go too once a newer entry or the project contradicts them. Code shows what was done, not why, nor that it was deliberate: an entry that holds a decision, its reason, a rejected alternative or a "leave this as it is" that the project does not state stays, trimmed to that part if the rest is readable elsewhere. Do not move anything into docs or skills; this session changes memory only.
- Obsolete: what it describes is gone. Delete it.
- Reversed: a decision the project or a later entry replaced. Rewrite it by memoryId to the decision that holds now, with one line on what it replaced and why when the reason is known: the abandoned choice and the reason for leaving it are what the code will never show.
- Contradicting entries: the dates settle most of them. When the newer one records a decision or a correction, it holds: merge the two into one entry as under Reversed. When the newer one only discusses or proposes a change, the older one still holds; that pair is a question for the user.
- Duplicates and overlapping entries: merge them into one entry, rewritten with ${t} action "save" and the surviving entry's memoryId, then delete the rest.
- Partly outdated: rewrite it by memoryId with what is true now.
- Wrong scope: something about this project filed under the user scope, or the other way round. Save it in the right scope, then delete the original.
- One-off task state and anything the save rules exclude: delete.
- A title with a date, or cut off mid-word: rewrite it by memoryId without the date, in at most 60 characters. The store keeps the dates, and they are what settles a contradiction.
- A title that names only a topic ("Product decisions, part 2", "Feedback: what is still open"): rewrite it by memoryId to name what the entry holds, so an agent can tell from the session index whether to read it. Do not split the entry to do so.
- Too many titles: sessions are given every title, newest first, in about ${maxLength.toLocaleString("en-US")} characters (roughly ${Math.floor(maxLength / 53)} titles). When the store holds more, merge related entries into topical ones, a short title with every still-true detail in the body, until the titles fit. Never delete what is still true just to fit.
- Entries marked flagged: leave them alone; the user decides on those.
An entry nothing contradicts still holds. Leave it as it is.

3. Ask the user only about a real discrepancy you cannot settle from the project or the dates: two entries that contradict each other where the newer one only proposes a change or the dates do not tell which came later, or an entry the project contradicts while it may record a decision the project has not caught up with yet. Put all such questions in one question form, a handful at most. Never ask the user to re-confirm a standing preference or fact that nothing contradicts; assume it still holds. Entries about the user can rarely be checked against anything, so this applies to them most of all.

4. Apply every change.

5. Reply with a short report in the language the user works in, as their instructions or memory say:
- removed: each title with one line on why;
- merged: which entries went into which;
- rewritten: each title and what changed;
- how many entries stayed as they were.
Nothing waits for approval. Keep the original text of what you changed in mind: if the user disagrees with something, you restore it from there.

--- STORED MEMORY ---
${entries}`
}

export function toDocsInstructions(t: string, entries: string, named: boolean): string {
  const intro = named
    ? `The memory entries below hold project knowledge (a rule, a recipe, a gotcha, a decision) that belongs in the project's agent docs, where every agent and teammate working here reads it. Memory reaches only this user. Move each one:`
    : `The memory entries below are everything stored about this project. Those that hold project knowledge (a rule, a recipe, a gotcha, a decision) belong in the project's agent docs, where every agent and teammate working here reads it. Memory reaches only this user. Some entries may not be project knowledge at all (a preference of the user, one-off task state): skip those and keep them in memory. Move each of the rest:`
  return `${intro}

1. Find where it belongs: the AGENTS.md, skill or module documentation an agent reads while doing the work the entry is about. Prefer an existing file and section over a new one. When the project has instructions for writing agent docs, follow them.
2. Check the entry against the code before writing it. When part of it is no longer true, write what is true now; when it is wrong as a whole or turns out to be about the user rather than the project, skip it and keep it in memory.
3. Add only what the file does not say yet, in that file's own style: no dates, no story of how it was learned, no people or private details.
4. Delete each moved entry from memory with ${t} action "delete" and its memoryId.

Do not commit: the changes stay in the working tree for the user to review. Reply with a short report in the language the user works in: each entry and the file it went to, and each skipped entry with one line on why.

--- ENTRIES TO MOVE ---
${entries}`
}

/** Entry names from the command text, which may or may not start with `/<command>`. */
export function parseNames(text: string, command: string): string[] {
  let rest = text.trim()
  const lead = `/${command}`
  if (rest === lead || rest.startsWith(lead) && /\s/.test(rest.charAt(lead.length))) rest = rest.slice(lead.length)
  return rest
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== "")
}

/** Each name is a memoryId (never ambiguous) or a title, case-insensitive; a title shared by several entries is ambiguous. */
export function pickEntries(
  entries: MemoryEntry[],
  names: string[],
): { found: MemoryEntry[]; missing: string[]; ambiguous: string[] } {
  const found: MemoryEntry[] = []
  const missing: string[] = []
  const ambiguous: string[] = []
  for (const name of names) {
    const wanted = name.trim().toLowerCase()
    const byId = entries.find((e) => e.memoryId === name)
    const byTitle = byId ? [] : entries.filter((e) => e.title.trim().toLowerCase() === wanted)
    const hit = byId ?? (byTitle.length === 1 ? byTitle[0] : undefined)
    if (byTitle.length > 1) ambiguous.push(name)
    else if (!hit) missing.push(name)
    else if (!found.includes(hit)) found.push(hit)
  }
  return { found, missing, ambiguous }
}
