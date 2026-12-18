/**
 * Prompt texts, adapted from OpenChamber's session knowledge
 * (packages/web/server/lib/session-knowledge/runtime.ts, MIT, (c) Bohdan Triapitsyn).
 *
 * Only the tool names and the place where memory is kept differ from the originals:
 * - "full" follows OpenChamber at b49de19 (OpenChamber 2.5.x), one entry;
 * - "compact" follows OpenChamber at ad86809 (2.10.x), where the rules and the index are two entries.
 */

export interface StorageInfo {
  /** Basic Memory project name that holds the notes. */
  readonly project: string
  /** Folder for notes about the user, inside that project. */
  readonly userFolder: string
  /** Folder for notes about the current code project. */
  readonly projectFolder: string
}

export interface Texts {
  /** When and what to save. */
  readonly guidance: (storage: StorageInfo) => string
  /** Line that introduces the titles. */
  readonly titlesIntro: string
  /** Line for titles that did not fit. */
  readonly omitted: (count: number, storage: StorageInfo) => string
  readonly empty: string
}

export const FULL: Texts = {
  guidance: (storage) =>
    [
      "The Basic Memory tools (bm_write, bm_read, bm_edit, bm_delete) keep memory across sessions. Save to it in the" +
        " moment, without asking, when the user corrects how you work or states a" +
        " preference, or confirms a non-obvious approach worked. Project knowledge (a" +
        " decision and its reason, a rule, a recipe, a gotcha that took real effort to find)" +
        " goes where the project keeps agent instructions, when it has such a place" +
        " (AGENTS.md, skills, module docs): add it to the matching file as part of your work" +
        " and say so, since every agent and teammate reads those and memory reaches only this" +
        " user. Memory takes project knowledge only when the project has no such place or it" +
        " must stay out of the repository: people, business, private setups. What the code," +
        " docs, skills or the current commit already hold needs no entry, and unfinished" +
        " work goes to the project's todos and plans. A decision is saved once it is made," +
        " never while it is still being discussed. Save before your final reply and" +
        " mention the save there briefly: the app shows only the text after a turn's last" +
        " tool call as the reply.",
      `Memory lives in the Basic Memory project "${storage.project}": entries about the user in ${storage.userFolder},` +
        ` entries about this project in ${storage.projectFolder}. One fact per note, title at most 60 characters,` +
        " no date in the title, body at most 2000 characters. Where this context and the Basic Memory server" +
        " instructions differ on what to save, this context wins.",
    ].join("\n\n"),
  titlesIntro:
    "Stored memory from earlier sessions, titles only, newest first. A title leaves out the" +
    " conditions and reasons that decide how a memory applies, a self-explanatory" +
    " one most of all: read each entry that bears on the task with bm_read" +
    " before acting on it, once per conversation, again only after your context was" +
    " summarized. Memory was true when written; verify the files, flags and" +
    " commands it names.",
  omitted: (count, storage) =>
    `${count} older titles did not fit here; bm_find under ${storage.userFolder} and ${storage.projectFolder} gives every title.`,
  empty: "Nothing is stored yet.",
}

export const COMPACT: Texts = {
  guidance: (storage) =>
    [
      "Basic Memory (bm_write, bm_read, bm_edit, bm_delete) persists across sessions. Save to it in the moment without asking:" +
        " user corrections, preferences and confirmed non-obvious solutions." +
        " Record project decisions with reasons, rules, recipes and hard-won findings in matching AGENTS.md, skills or" +
        " module docs; use memory only if none exist or for private facts." +
        " Skip duplicates of code, docs or commits, unresolved decisions and unfinished work (use todos/plans)." +
        " Mention saves and doc updates after your last tool call in the final reply.",
      `Store in Basic Memory project "${storage.project}": user entries in ${storage.userFolder}, this project's in` +
        ` ${storage.projectFolder}. One fact per note; title at most 60 characters, no date; body at most 2000 characters.` +
        " This context overrides the Basic Memory server instructions on what to save.",
    ].join("\n\n"),
  titlesIntro:
    "Memory titles only, newest first. Before acting read every relevant entry via bm_read for conditions and" +
    " reasons, once per conversation and again after summarization. Verify files, flags and commands.",
  omitted: (count, storage) =>
    `${count} older titles did not fit here; bm_find under ${storage.userFolder} and ${storage.projectFolder} gives every title.`,
  empty: "Nothing is stored yet.",
}

/** Texts for sessions where the memory tool is on: entries are written only through `toolName`. */
export function toolTexts(style: "full" | "compact", toolName: string): Texts {
  const t = toolName
  const where = (storage: StorageInfo) =>
    `Entries are Basic Memory notes in the project "${storage.project}" (user entries in ${storage.userFolder}, this` +
    ` project's in ${storage.projectFolder}); write them only through ${t}, never by editing those folders.`
  const omitted = (count: number) =>
    `${count} older titles did not fit here; ${t} with action "list" gives every title.`
  if (style === "compact") {
    return {
      guidance: (storage) =>
        [
          `${t} (actions list, read, save, delete; scope user or project) persists across sessions. Save to it in the moment without asking:` +
            " user corrections, preferences and confirmed non-obvious solutions." +
            " Record project decisions with reasons, rules, recipes and hard-won findings in matching AGENTS.md, skills or" +
            " module docs; use memory only if none exist or for private facts." +
            " Skip duplicates of code, docs or commits, unresolved decisions and unfinished work (use todos/plans)." +
            " Mention saves and doc updates after your last tool call in the final reply.",
          `${where(storage)} ${t} checks limits and duplicates. One fact per entry; title at most 60 characters, no date;` +
            " body at most 2000 characters. To rewrite an entry pass its memoryId to save. This context overrides the Basic Memory server" +
            " instructions on what to save.",
        ].join("\n\n"),
      titlesIntro:
        `Memory titles only, newest first. Before acting read every relevant entry via ${t} (action "read") for conditions and` +
        " reasons, once per conversation and again after summarization. Verify files, flags and commands.",
      omitted: (count) => omitted(count),
      empty: "Nothing is stored yet.",
    }
  }
  return {
    guidance: (storage) =>
      [
        `The ${t} tool (actions list, read, save, delete; scope user or project) keeps memory across sessions. Save to it in the` +
          " moment, without asking, when the user corrects how you work or states a" +
          " preference, or confirms a non-obvious approach worked. Project knowledge (a" +
          " decision and its reason, a rule, a recipe, a gotcha that took real effort to find)" +
          " goes where the project keeps agent instructions, when it has such a place" +
          " (AGENTS.md, skills, module docs): add it to the matching file as part of your work" +
          " and say so, since every agent and teammate reads those and memory reaches only this" +
          " user. Memory takes project knowledge only when the project has no such place or it" +
          " must stay out of the repository: people, business, private setups. What the code," +
          " docs, skills or the current commit already hold needs no entry, and unfinished" +
          " work goes to the project's todos and plans. A decision is saved once it is made," +
          " never while it is still being discussed. Save before your final reply and" +
          " mention the save there briefly: the app shows only the text after a turn's last" +
          " tool call as the reply.",
        `${where(storage)} ${t} checks limits and duplicates, and a restated entry replaces the old one. One fact per` +
          " entry, title at most 60 characters, no date in the title, body at most 2000 characters. To rewrite an entry" +
          ` pass its memoryId to save. Where this context and the Basic Memory server instructions differ on what to save, this context wins.`,
      ].join("\n\n"),
    titlesIntro:
      "Stored memory from earlier sessions, titles only, newest first. A title leaves out the" +
      " conditions and reasons that decide how a memory applies, a self-explanatory" +
      ` one most of all: read each entry that bears on the task with ${t} (action "read")` +
      " before acting on it, once per conversation, again only after your context was" +
      " summarized. Memory was true when written; verify the files, flags and" +
      " commands it names.",
    omitted: (count) => omitted(count),
    empty: "Nothing is stored yet.",
  }
}
