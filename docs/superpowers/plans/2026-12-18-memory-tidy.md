# Memory Tidy and Move to docs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the `/memory-tidy` and `/memory-to-docs` commands, which send OpenChamber's Tidy and Move to docs instructions with the stored entries into the current session.

**Architecture:**
- `src/tidy.ts` holds pure code: entry formatting, the two instruction texts with the plugin's substitutions, and command-argument parsing and matching.
- `src/commands.ts` holds the two command definitions. They depend on injected functions (stores, session lookup, memory-off check, send), so they can be tested without OpenCode.
- `src/index.ts` registers the commands when the tool is on. It builds those functions from `ctx`, and the memory-off check is shared with the index sync.

**Tech Stack:** TypeScript (strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), Bun tests, `@opencode/plugin` promise API; no runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-18-memory-tidy-design.md` (part 2). Part 1's spec, `docs/superpowers/specs/2026-12-18-memory-tool-design.md`, has the storage model.

## Global Constraints

- Command names `memory-tidy` and `memory-to-docs`. Register them only when `options.tool` is true. Command names do not change with `toolName`.
- The texts are OpenChamber's `memory.tidy.*` and `memory.toDocs.*`, copied verbatim (they are in Task 1). The only changes allowed:
  - the tool name (`toolName`);
  - the action references (`<toolName> action "<action>"`);
  - scope `global` → `user`;
  - the index-size sentence, built from `maxLength`;
  - the no-argument intro of `/memory-to-docs`.
- Entry format:
  - `#### <title>`
  - a line `memoryId: <id> | scope: <user|project> | type: <type> | created YYYY-MM-DD | updated YYYY-MM-DD`, plus ` | flagged` when flagged
  - an empty line, then the body.
- Scope headings are `### About the user (scope: user)` and `### About this project (scope: project)`. An empty scope shows `No entries.`.
- Delivery is one `session.synthetic` call:
  - `text` = visible text + `"\n\n"` + instructions;
  - `description` = visible text;
  - `delivery` = the command invocation's `delivery`;
  - no `resume` field.
- Every refusal throws `Error(<text>)` from `execute` and sends nothing. The refusal texts, exactly:
  - `Memory is off for this agent or session`
  - `Stored memory could not be read; try again`
  - `Memory is empty, nothing to tidy`
  - `No project memory to move`
  - `No project memory matches: <names joined by ", ">`
  - `Held back by the injection filter, check these first: <titles joined by ", ">`
- `/memory-to-docs` works on scope `project` only. Flagged entries are never sent by it.
- In CLI mode (`store.hasBodies === false`), bodies are read with at most 4 concurrent `store.read` calls. Any `undefined` read is a refusal (`Stored memory could not be read; try again`).
- Commit messages end with these two lines:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01LXqdd3vZHa8t71Za4oKvyj
  ```
  Never put a model identifier anywhere in commits or files.
- README and spec are in Russian. Keep the surrounding style.

## Review Focus

1. **One unreadable note in cloud mode.** The whole command refuses with `Stored memory could not be read; try again`. It never sends a partial list. (Test in Task 2.)
2. **The command text may or may not include the command name** (`/memory-to-docs A, B` or `A, B`). Both parse to `["A", "B"]`. (Test in Task 1.)
3. **A custom `toolName`.** No `openchamber_memory` and no `memory.` action references survive in either text. (Test in Task 1.)
4. **A session whose agent is excluded, or a child session with `childSessions: false`.** It refuses without reading stores or sending. (Test in Task 2.)
5. **A flagged entry named explicitly in `/memory-to-docs`.** It refuses with the held-back list, not "no match". (Test in Task 2.)

---

### Task 1: Texts, entry formatting and argument parsing

**Files:**
- Create: `src/tidy.ts`
- Test: `test/tidy.test.ts`

**Interfaces:**
- Consumes: `MemoryEntry`, `Scope` from `src/store.ts`.
- Produces (all exported from `src/tidy.ts`):
  - `TIDY_VISIBLE: string`, `TO_DOCS_VISIBLE: string`
  - `formatEntry(entry: MemoryEntry, scope: Scope): string`
  - `formatMemory(memory: { user: MemoryEntry[]; project: MemoryEntry[] }): string`, which renders the user scope, then the project scope, joined by `"\n\n"`.
  - `tidyInstructions(toolName: string, maxLength: number, entries: string): string`
  - `toDocsInstructions(toolName: string, entries: string, named: boolean): string`
  - `parseNames(text: string, command: string): string[]`
  - `pickEntries(entries: MemoryEntry[], names: string[]): { found: MemoryEntry[]; missing: string[] }`

The exact texts, with `${t}` = toolName. These are the copy to transcribe; they are taken from OpenChamber `packages/ui/src/lib/magicPrompts.ts` (MIT, (c) Bohdan Triapitsyn — add that attribution comment):

```text
TIDY_VISIBLE = Tidy up my memory: drop what is outdated, merge duplicates, and fix what has changed.
TO_DOCS_VISIBLE = Move these memory entries into the project's agent docs.
```

Tidy instructions. Copy verbatim, with the substitutions already applied:

```text
You are tidying up the memory you keep through the ${t} tool. Agents save entries as they work and rarely revisit them, while the code and the decisions behind them keep moving. Your job is to bring the store back in line with what is true now. Every stored entry is listed in full below, so you do not need ${t} actions "read" or "list".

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
${entries}
```

Move to docs instructions. The first paragraph depends on `named`:

```text
[named = true]
The memory entries below hold project knowledge (a rule, a recipe, a gotcha, a decision) that belongs in the project's agent docs, where every agent and teammate working here reads it. Memory reaches only this user. Move each one:

[named = false]
The memory entries below are everything stored about this project. Those that hold project knowledge (a rule, a recipe, a gotcha, a decision) belong in the project's agent docs, where every agent and teammate working here reads it. Memory reaches only this user. Some entries may not be project knowledge at all (a preference of the user, one-off task state): skip those and keep them in memory. Move each of the rest:
```

Then, the same for both:

```text

1. Find where it belongs: the AGENTS.md, skill or module documentation an agent reads while doing the work the entry is about. Prefer an existing file and section over a new one. When the project has instructions for writing agent docs, follow them.
2. Check the entry against the code before writing it. When part of it is no longer true, write what is true now; when it is wrong as a whole or turns out to be about the user rather than the project, skip it and keep it in memory.
3. Add only what the file does not say yet, in that file's own style: no dates, no story of how it was learned, no people or private details.
4. Delete each moved entry from memory with ${t} action "delete" and its memoryId.

Do not commit: the changes stay in the working tree for the user to review. Reply with a short report in the language the user works in: each entry and the file it went to, and each skipped entry with one line on why.

--- ENTRIES TO MOVE ---
${entries}
```

- [ ] **Step 1: Write the failing tests** in `test/tidy.test.ts`:
  - `formatEntry` with `{memoryId: "a", title: "T", body: "B", type: "fact", createdAt: Date.UTC(2026,0,2), updatedAt: Date.UTC(2026,1,3), flagged: false}` and scope `"user"` equals `"#### T\nmemoryId: a | scope: user | type: fact | created 2026-01-02 | updated 2026-02-03\n\nB"`. With `flagged: true`, the meta line ends `| updated 2026-02-03 | flagged`.
  - `formatMemory({user: [], project: [e]})` starts with `"### About the user (scope: user)\n\nNo entries.\n\n### About this project (scope: project)\n\n#### "`.
  - `tidyInstructions("memory", 8000, "X")` contains `"about 8,000 characters (roughly 150 titles)"`, `"through the memory tool"` and `'with memory action "save"'`, and ends with `"--- STORED MEMORY ---\nX"`.
  - `tidyInstructions("recall", 12000, "X")` contains `"about 12,000 characters (roughly 226 titles)"`. It does not match `/openchamber_memory|memory\.(read|list|save|delete)|\(global\)/`. (Review Focus 3.)
  - `toDocsInstructions("recall", "X", true)` starts with `"The memory entries below hold project knowledge"`. With `named` false it starts with `"The memory entries below are everything stored about this project."` and contains `"keep them in memory. Move each of the rest:"`. Both contain `'with recall action "delete"'` and end with `"--- ENTRIES TO MOVE ---\nX"`.
  - `parseNames("/memory-to-docs A, B\nC ,", "memory-to-docs")` and `parseNames("A, B\nC ,", "memory-to-docs")` both equal `["A", "B", "C"]`. `parseNames("  ", "memory-to-docs")` equals `[]`. (Review Focus 2.)
  - `pickEntries` with entries titled `"Release flow"` (id `release-flow`) and `"Build flags"` (id `build-flags`):
    - names `["release FLOW", "build-flags", "nope"]` give `found` with both entries in that order, and `missing` `["nope"]`;
    - a name that matches the same entry twice yields it once.
- [ ] **Step 2: Run** `bun test test/tidy.test.ts`. Expected: FAIL, module `../src/tidy.ts` not found.
- [ ] **Step 3: Implement `src/tidy.ts`** with the interfaces above. Dates use `new Date(ms).toISOString().slice(0, 10)`. `parseNames` drops a leading `/<command>` token when present, splits on `/[,\n]/`, trims, and drops empty items. `pickEntries` matches each name first as an exact `memoryId`, then as a case-insensitive trimmed title, keeps the order of first match, and dedupes.
- [ ] **Step 4: Run** `bun test test/tidy.test.ts && npx tsc --noEmit`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `src/tidy.ts` and `test/tidy.test.ts` with the message "Add Tidy and Move to docs texts and entry formatting".

### Task 2: Command definitions

**Files:**
- Create: `src/commands.ts`
- Test: `test/commands.test.ts`

**Interfaces:**
- Consumes: everything Task 1 produces; `MemoryStores` from `src/actions.ts`; `ScopeStore`, `MemoryEntry` from `src/store.ts`.
- Produces:
  ```ts
  export interface CommandSession { readonly parentID?: string; readonly agent?: string; readonly location: { readonly directory: string } }
  export interface CommandDeps {
    readonly toolName: string
    readonly maxLength: number
    readonly session: (sessionID: string) => Promise<CommandSession>
    readonly memoryOff: (session: CommandSession) => Promise<boolean>
    readonly stores: (directory: string) => Promise<MemoryStores>
    readonly send: (input: { sessionID: string; text: string; description: string; delivery: "steer" | "queue" }) => Promise<void>
  }
  export interface MemoryCommand {
    readonly name: string
    readonly description: string
    readonly execute: (input: { sessionID: string; prompt: { text: string }; delivery: "steer" | "queue" }) => Promise<void>
  }
  export function createMemoryCommands(deps: CommandDeps): MemoryCommand[]   // [memory-tidy, memory-to-docs]
  export function loadEntries(store: ScopeStore, concurrency?: number): Promise<MemoryEntry[]>   // default 4
  ```
- Command descriptions, exactly:
  - `memory-tidy`: `Tidy up memory: drop what is outdated, merge duplicates, fix what has changed`
  - `memory-to-docs`: `Move project memory into the project's agent docs; name entries by title or memoryId, comma-separated, or none for all`

- [ ] **Step 1: Write the failing tests** in `test/commands.test.ts`. Use fake stores built from arrays (`hasBodies` true or false; `read` returns the entry or `undefined`) and a `sent` array.
  - **Tidy happy path.** `sent` has exactly one item. Its `description` is `TIDY_VISIBLE`, its `delivery` echoes the invocation's, and its `text` is `` `${TIDY_VISIBLE}\n\n${tidyInstructions("memory", 8000, formatMemory(...))}` `` with the full bodies.
  - **Tidy with both scopes empty.** It rejects with `"Memory is empty, nothing to tidy"`, and `sent` stays empty.
  - **Memory off.** `memoryOff` resolves true, so both commands reject with `"Memory is off for this agent or session"`. `stores` is never called and `sent` stays empty. (Review Focus 4.)
  - **CLI mode.** With `hasBodies: false`, `loadEntries` reads each id and returns the bodies. While reading 10 entries, the peak number of reads in flight is ≤ 4. If one `read` resolves `undefined`, the commands reject with `"Stored memory could not be read; try again"` and `sent` stays empty. (Review Focus 1.)
  - **A `stores()` rejection** also rejects with `"Stored memory could not be read; try again"`.
  - **To-docs without names.** It sends the unflagged project entries only, with `named` false and visible `TO_DOCS_VISIBLE`. User entries never appear in the text.
  - **To-docs with names.** `prompt.text` `"/memory-to-docs Release flow"` sends only that entry, with `named` true.
  - **To-docs with a name that matches nothing.** It rejects with `"No project memory matches: nope"`.
  - **To-docs with a flagged entry named.** It rejects with `"Held back by the injection filter, check these first: <its title>"`. (Review Focus 5.)
  - **To-docs with no unflagged project entries and no names.** It rejects with `"No project memory to move"`.
- [ ] **Step 2: Run** `bun test test/commands.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `src/commands.ts`.**
  - Order in each `execute`:
    1. Look up the session, then call `memoryOff`.
    2. Call `stores(session.location.directory)`.
    3. Run `loadEntries` for the needed scopes.
    4. Build the text, then `send`.
  - Any error from steps 2–3 becomes `Error("Stored memory could not be read; try again")`.
  - In `memory-to-docs`, match names (`pickEntries`) against all project entries, flagged included. Named flagged entries produce the held-back refusal, which takes precedence over the missing refusal when both apply.
- [ ] **Step 4: Run** `bun test test/commands.test.ts && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `src/commands.ts` and `test/commands.test.ts` with the message "Add /memory-tidy and /memory-to-docs command definitions".

### Task 3: Plugin wiring, README, spec status

**Files:**
- Modify: `src/index.ts`
- Modify: `test/plugin.test.ts` (extend `fakeContext` with `command.transform` and `session.synthetic`)
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-12-18-memory-tool-design.md` (part 2 status row and the outline)

**Interfaces:**
- Consumes: `createMemoryCommands`, `CommandDeps` (Task 2).
- Produces: `export async function memoryOffFor(ctx: Context, options: Options, session: { parentID?: string; agent?: string }): Promise<boolean>` in `src/index.ts`.
  - It holds the sync's existing rule: look up the agent (session agent, else the first of `ctx.agent.list()`) only when `excludeAgents` is non-empty and the session is not an off child, then apply `isMemoryOff`.
  - `createSync` uses it instead of its inline copy.

- [ ] **Step 1: Write the failing tests** in `test/plugin.test.ts`. `fakeContext` records `command.transform` additions into `commands` and `session.synthetic` inputs into `synthetic`, and can fail `command.transform`.
  - **With default options.** Setup registers commands named `memory-tidy` and `memory-to-docs`. Running `memory-tidy` for a session over the fixture records one synthetic. That synthetic's `sessionID` is the session, its `description` is the tidy visible text, and its `text` contains `"#### PR lists: one or two sentences per PR"` and `"#### Release branch naming"`.
  - **With `tool: false`.** No commands are registered.
  - **When `command.transform` rejects.** The index is still written on a prompt, and the log names `memory commands not registered`.
  - **Child session.** `memory-tidy` from a child session with `childSessions` false rejects with `"Memory is off for this agent or session"`, and `agent.list` is not called. Count calls in the fake.
  - **Cleanup.** Disposes the command registration.
- [ ] **Step 2: Run** `bun test test/plugin.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement in `src/index.ts`.**
  - Extract `memoryOffFor` and use it in `createSync`.
  - Inside `if (options.tool)`, register the commands with `ctx.command.transform((editor) => commands.forEach((c) => editor.add(c)))`, in its own `try/catch` that logs `memory commands not registered: <message>`, and push the registration.
  - The deps:
    - `session` → `ctx.session.get({sessionID})`;
    - `memoryOff` → `memoryOffFor`;
    - `stores` → `reader.stores`;
    - `send` → `ctx.session.synthetic({ sessionID, text, description, delivery })`;
    - `toolName` and `maxLength` from options.
- [ ] **Step 4: Update README.md.**
  - Add a section «Команды `/memory-tidy` и `/memory-to-docs`». It covers:
    - what each command does;
    - that they work in the current session, so run `/new` first to keep tidy-up apart from work;
    - names separated by commas or new lines; a title with a comma is named by its memoryId;
    - the refusals;
    - that doc edits are not committed;
    - that in cloud mode bodies are read one CLI call per entry, so the command takes a while.
  - In «Чего здесь нет», remove Tidy and Move to docs.
  - Note that `/memory-to-docs` without arguments sends all project entries until dreaming exists.
  - In part 1's spec, set the part 2 row status to «`2026-12-18-memory-tidy-design.md`» and replace the outline's «Открытый вопрос» line with «Решено: текущая сессия (см. дизайн части 2)».
- [ ] **Step 5: Run** `bun test && npx tsc --noEmit`. Expected: all pass, except the 2 gated E2E skips. No type errors.
- [ ] **Step 6: Commit** the four files with the message "Register memory commands and document them".
