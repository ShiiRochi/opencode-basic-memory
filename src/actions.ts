// Actions of the memory tool. Checks and texts follow OpenChamber
// (MIT, (c) Bohdan Triapitsyn): agent-memory/actions.ts and runtime.ts.

import { memoryType, type MemoryType } from "./note.ts"
import { findRelated, findRestatement } from "./similarity.ts"
import { withLock, type MemoryEntry, type Scope, type ScopeStore } from "./store.ts"

export class MemoryError extends Error {}

export interface MemoryStores {
  readonly user: ScopeStore
  readonly project: ScopeStore
}

export interface ActionsDeps {
  readonly stores: (directory: string) => Promise<MemoryStores>
  readonly limits: { readonly user: number; readonly project: number }
  readonly onWrite?: () => void
}

const TITLE_LIMIT = 60
const BODY_LIMIT = 2000

const RELATED_NOTE =
  "Stored as a new entry. These stored entries share much of its wording. If it replaces or reverses one of them, rewrite that one by memoryId to what holds now, with a line on what changed and why, then delete the entry just saved. If they are about different things, leave both."
const FLAG_WARNING =
  "Stored, but held back from future sessions: this text reads as an instruction to the model rather than a fact. Tell the user the note's path so they can check it."
const UNREADABLE = "Stored memory could not be read; try again before assuming it is absent"

interface Summary {
  memoryId: string
  title: string
  type: MemoryType
  scope: Scope
  flagged?: true
  /** Where the note lives in the Basic Memory project; given for flagged saves, so the user can check it. */
  path?: string
}

function summary(entry: MemoryEntry, scope: Scope): Summary {
  const result: Summary = { memoryId: entry.memoryId, title: entry.title, type: entry.type, scope }
  if (entry.flagged) result.flagged = true
  return result
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

function scopeOf(value: unknown): Scope | undefined {
  if (value === "user" || value === "global") return "user"
  if (value === "project") return "project"
  return undefined
}

function requireScope(value: unknown): Scope {
  const scope = scopeOf(value)
  if (!scope) throw new MemoryError("scope must be user or project")
  return scope
}

async function listOf(store: ScopeStore): Promise<MemoryEntry[]> {
  try {
    return await store.list()
  } catch {
    throw new MemoryError(UNREADABLE)
  }
}

export function createMemoryActions(deps: ActionsDeps): (input: unknown, directory: string) => Promise<unknown> {
  const changed = () => deps.onWrite?.()

  async function list(args: Record<string, unknown>, stores: MemoryStores) {
    const given = args.scope === undefined || args.scope === null ? undefined : requireScope(args.scope)
    if (given) {
      const entries = await listOf(stores[given])
      return { memories: entries.map((entry) => summary(entry, given)) }
    }
    const result: { memories: Summary[]; userUnavailable?: true; projectUnavailable?: true } = { memories: [] }
    for (const scope of ["project", "user"] as const) {
      try {
        const entries = await stores[scope].list()
        result.memories.push(...entries.map((entry) => summary(entry, scope)))
      } catch {
        if (scope === "user") result.userUnavailable = true
        else result.projectUnavailable = true
      }
    }
    return result
  }

  async function read(args: Record<string, unknown>, stores: MemoryStores) {
    const memoryId = text(args.memoryId)?.trim() || undefined
    const title = text(args.title)?.trim() || undefined
    if (!memoryId && !title) throw new MemoryError("read requires memoryId or title")
    const given = args.scope === undefined || args.scope === null ? undefined : requireScope(args.scope)
    const scopes: Scope[] = given ? [given] : ["project", "user"]
    let failed = false
    for (const scope of scopes) {
      const store = stores[scope]
      let found: MemoryEntry | undefined
      try {
        if (memoryId) {
          found = await store.read(memoryId)
        } else {
          const lower = title!.toLowerCase()
          found = (await store.list()).find((entry) => entry.title.toLowerCase() === lower)
          // A listed entry without a body must be read; if that finds nothing, the scope could not be read in full.
          if (found && !store.hasBodies) {
            found = await store.read(found.memoryId)
            if (!found) {
              failed = true
              continue
            }
          }
        }
      } catch {
        failed = true
        continue
      }
      if (found) {
        return {
          memory: {
            ...summary(found, scope),
            body: found.body,
            updated: new Date(found.updatedAt).toISOString().slice(0, 10),
          },
        }
      }
    }
    if (failed) throw new MemoryError(UNREADABLE)
    throw new MemoryError(given ? "No memory matches that id or title in this scope" : "No memory matches that id or title")
  }

  async function save(args: Record<string, unknown>, stores: MemoryStores) {
    const scope = requireScope(args.scope)
    const title = text(args.title)?.trim() ?? ""
    const body = text(args.body)?.trim() ?? ""
    if (!title) throw new MemoryError("title is required for save")
    if (!body) throw new MemoryError("body is required for save")
    if (title.length > TITLE_LIMIT) {
      throw new MemoryError(`title holds at most ${TITLE_LIMIT} characters, and this one is ${title.length}`)
    }
    if (body.length > BODY_LIMIT) {
      throw new MemoryError(`body holds at most ${BODY_LIMIT} characters, and this one is ${body.length}`)
    }
    let type: MemoryType | undefined
    if (args.type !== undefined && args.type !== null) {
      type = memoryType(args.type)
      if (args.type !== type) throw new MemoryError("type must be fact, preference, or reference")
    }
    const memoryId = text(args.memoryId)?.trim() || undefined
    const store = stores[scope]

    return withLock(store.key, async () => {
      const entries = await listOf(store)
      const finish = (entry: MemoryEntry, replaced: boolean, related: MemoryEntry[] = []) => {
        changed()
        const result: {
          saved: true
          memory: Summary
          replaced: boolean
          related?: Summary[]
          relatedNote?: string
          warning?: string
        } = { saved: true, memory: summary(entry, scope), replaced }
        if (entry.flagged) result.memory.path = `${store.folder}/${entry.memoryId}.md`
        if (related.length > 0) {
          result.related = related.map((item) => summary(item, scope))
          result.relatedNote = RELATED_NOTE
        }
        if (entry.flagged) result.warning = FLAG_WARNING
        return result
      }
      const change = type ? { title, body, type } : { title, body }

      if (memoryId) {
        const updated = await store.rewrite(memoryId, change)
        if (!updated) throw new MemoryError("No memory has that id in this scope")
        return finish(updated, true)
      }

      const found = findRestatement(entries, title, body, store.hasBodies)
      if (found) {
        const updated = await store.rewrite(found.memoryId, change)
        if (!updated) throw new MemoryError(UNREADABLE)
        return finish(updated, true)
      }

      const limit = deps.limits[scope]
      if (entries.length >= limit) {
        const lines = entries.map((entry) => `- ${entry.title}`).join("\n")
        throw new MemoryError(
          `${scope} memory is full (${entries.length}/${limit} entries). Consolidate before saving anything else: merge overlapping entries by rewriting one with its memoryId, and delete what is stale or wrong. Then retry this save, all in this turn. Current entries:\n${lines}`,
        )
      }
      const related = store.hasBodies ? findRelated(entries, title, body) : []
      const created = await store.create({ title, body, type: type ?? "fact" })
      return finish(created, false, related)
    })
  }

  async function remove(args: Record<string, unknown>, stores: MemoryStores) {
    const scope = requireScope(args.scope)
    const memoryId = text(args.memoryId)?.trim()
    if (!memoryId) throw new MemoryError("memoryId is required for delete")
    const store = stores[scope]
    return withLock(store.key, async () => {
      if (!(await store.remove(memoryId))) throw new MemoryError("No memory has that id in this scope")
      changed()
      return { deleted: true as const, memoryId }
    })
  }

  return async (input, directory) => {
    const args = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
    const action = text(args.action)
    if (action !== "list" && action !== "read" && action !== "save" && action !== "delete") {
      throw new MemoryError(`Unsupported memory action: ${action || "missing"}`)
    }
    const stores = await deps.stores(directory)
    if (action === "list") return list(args, stores)
    if (action === "read") return read(args, stores)
    if (action === "save") return save(args, stores)
    return remove(args, stores)
  }
}
