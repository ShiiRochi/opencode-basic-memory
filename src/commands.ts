// The /memory-tidy and /memory-to-docs commands. Pure: stores, session lookup,
// the memory-off check and delivery are injected.

import type { MemoryStores } from "./actions.ts"
import type { MemoryEntry, ScopeStore } from "./store.ts"
import {
  TIDY_VISIBLE,
  TO_DOCS_VISIBLE,
  formatEntry,
  formatMemory,
  parseNames,
  pickEntries,
  tidyInstructions,
  toDocsInstructions,
} from "./tidy.ts"

export interface CommandSession {
  readonly parentID?: string
  readonly agent?: string
  readonly location: { readonly directory: string }
}

export interface CommandDeps {
  readonly toolName: string
  readonly maxLength: number
  readonly session: (sessionID: string) => Promise<CommandSession>
  readonly memoryOff: (session: CommandSession) => Promise<boolean>
  readonly stores: (directory: string) => Promise<MemoryStores>
  readonly send: (input: {
    sessionID: string
    text: string
    description: string
    delivery: "steer" | "queue"
  }) => Promise<void>
}

export interface MemoryCommand {
  readonly name: string
  readonly description: string
  readonly execute: (input: {
    sessionID: string
    prompt: { text: string }
    delivery: "steer" | "queue"
  }) => Promise<void>
}

const UNREADABLE = "Stored memory could not be read; try again"

/** All entries of a scope with bodies. In CLI mode bodies are read with at most `concurrency` reads in flight. */
export async function loadEntries(store: ScopeStore, concurrency = 4): Promise<MemoryEntry[]> {
  const listed = await store.list()
  if (store.hasBodies) return listed
  const result: MemoryEntry[] = new Array(listed.length)
  let next = 0
  const worker = async () => {
    while (next < listed.length) {
      const i = next++
      const read = await store.read(listed[i]!.memoryId)
      if (!read) throw new Error(UNREADABLE)
      result[i] = read
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, listed.length) }, worker))
  return result
}

export function createMemoryCommands(deps: CommandDeps): MemoryCommand[] {
  /** Looks up the session, refuses when memory is off, then loads the stores and the entries `load` asks for. */
  async function prepare<T>(sessionID: string, load: (stores: MemoryStores) => Promise<T>): Promise<T> {
    const session = await deps.session(sessionID)
    if (await deps.memoryOff(session)) throw new Error("Memory is off for this agent or session")
    try {
      return await load(await deps.stores(session.location.directory))
    } catch {
      throw new Error(UNREADABLE)
    }
  }

  const tidy: MemoryCommand = {
    name: "memory-tidy",
    description: "Tidy up memory: drop what is outdated, merge duplicates, fix what has changed",
    execute: async ({ sessionID, delivery }) => {
      const [user, project] = await prepare(sessionID, (s) => Promise.all([loadEntries(s.user), loadEntries(s.project)]))
      if (user.length === 0 && project.length === 0) throw new Error("Memory is empty, nothing to tidy")
      const instructions = tidyInstructions(deps.toolName, deps.maxLength, formatMemory({ user, project }))
      await deps.send({ sessionID, text: `${TIDY_VISIBLE}\n\n${instructions}`, description: TIDY_VISIBLE, delivery })
    },
  }

  const toDocs: MemoryCommand = {
    name: "memory-to-docs",
    description:
      "Move project memory into the project's agent docs; name entries by title or memoryId, comma-separated, or none for all",
    execute: async ({ sessionID, prompt, delivery }) => {
      const all = await prepare(sessionID, (s) => loadEntries(s.project))
      const names = parseNames(prompt.text, "memory-to-docs")
      let chosen: MemoryEntry[]
      if (names.length === 0) {
        chosen = all.filter((e) => !e.flagged)
        if (chosen.length === 0) throw new Error("No project memory to move")
      } else {
        const { found, missing } = pickEntries(all, names)
        const held = found.filter((e) => e.flagged)
        if (held.length > 0) {
          throw new Error(`Held back by the injection filter, check these first: ${held.map((e) => e.title).join(", ")}`)
        }
        if (missing.length > 0) throw new Error(`No project memory matches: ${missing.join(", ")}`)
        chosen = found
      }
      const entries = chosen.map((e) => formatEntry(e, "project")).join("\n\n")
      const instructions = toDocsInstructions(deps.toolName, entries, names.length > 0)
      await deps.send({
        sessionID,
        text: `${TO_DOCS_VISIBLE}\n\n${instructions}`,
        description: TO_DOCS_VISIBLE,
        delivery,
      })
    },
  }

  return [tidy, toDocs]
}
