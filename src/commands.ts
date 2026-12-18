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
  readonly log?: (message: string) => void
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

/** Reads one entry body at a time per free slot (at most `concurrency` in flight); after one failure nothing new starts. */
export function createReader(concurrency = 4): (store: ScopeStore, memoryId: string) => Promise<MemoryEntry> {
  let active = 0
  let failed = false
  const waiting: Array<() => void> = []
  const acquire = async () => {
    if (active >= concurrency) await new Promise<void>((resolve) => waiting.push(resolve))
    else active++
  }
  const release = () => {
    const next = waiting.shift()
    if (next) next()
    else active--
  }
  return async (store, memoryId) => {
    await acquire()
    try {
      if (failed) throw new Error(UNREADABLE)
      const read = await store.read(memoryId)
      if (!read) throw new Error(`memory ${memoryId} could not be read`)
      return read
    } catch (error) {
      failed = true
      throw error
    } finally {
      release()
    }
  }
}

/** The entries with bodies. In CLI mode (no bodies in the list) each body is read through `reader`. */
export async function loadBodies(
  store: ScopeStore,
  listed: MemoryEntry[],
  reader: ReturnType<typeof createReader> = createReader(),
): Promise<MemoryEntry[]> {
  if (store.hasBodies) return listed
  return Promise.all(listed.map((e) => reader(store, e.memoryId)))
}

/** All entries of a scope with bodies. */
export async function loadEntries(store: ScopeStore, reader?: ReturnType<typeof createReader>): Promise<MemoryEntry[]> {
  return loadBodies(store, await store.list(), reader)
}

export function createMemoryCommands(deps: CommandDeps): MemoryCommand[] {
  /** Looks up the session, refuses when memory is off, then loads the stores and the entries `load` asks for. */
  async function prepare<T>(sessionID: string, load: (stores: MemoryStores) => Promise<T>): Promise<T> {
    const session = await deps.session(sessionID)
    if (await deps.memoryOff(session)) throw new Error("Memory is off for this agent or session")
    try {
      return await load(await deps.stores(session.location.directory))
    } catch (error) {
      deps.log?.(`stored memory could not be read: ${error instanceof Error ? error.message : String(error)}`)
      throw new Error(UNREADABLE)
    }
  }

  const tidy: MemoryCommand = {
    name: "memory-tidy",
    description: "Tidy up memory: drop what is outdated, merge duplicates, fix what has changed",
    execute: async ({ sessionID, delivery }) => {
      const [user, project] = await prepare(sessionID, (s) => {
        const reader = createReader()
        return Promise.all([loadEntries(s.user, reader), loadEntries(s.project, reader)])
      })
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
      const names = parseNames(prompt.text, "memory-to-docs")
      const loaded = await prepare(sessionID, async (s) => {
        const reader = createReader()
        const list = await s.project.list()
        if (names.length === 0) {
          const read = await loadBodies(s.project, list.filter((e) => !e.flagged), reader)
          return { total: list.length, listedFlagged: list.filter((e) => e.flagged), read, missing: [], ambiguous: [] }
        }
        const { found, missing, ambiguous } = pickEntries(list, names)
        return { total: list.length, listedFlagged: [], read: await loadBodies(s.project, found, reader), missing, ambiguous }
      })
      const held = [...loaded.listedFlagged, ...loaded.read.filter((e) => e.flagged)]
      const heldBack = () =>
        new Error(`Held back by the injection filter, check these first: ${held.map((e) => e.title).join(", ")}`)
      const chosen = loaded.read.filter((e) => !e.flagged)
      if (names.length === 0) {
        if (chosen.length === 0) {
          if (loaded.total > 0) throw heldBack()
          throw new Error("No project memory to move")
        }
      } else {
        if (held.length > 0) throw heldBack()
        if (loaded.missing.length > 0) throw new Error(`No project memory matches: ${loaded.missing.join(", ")}`)
        if (loaded.ambiguous.length > 0) {
          throw new Error(`Several project entries share the title: ${loaded.ambiguous.join(", ")}; name them by memoryId`)
        }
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
