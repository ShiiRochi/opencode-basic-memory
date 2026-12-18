import type { Plugin } from "@opencode/plugin"
import { build } from "./block.ts"
import { MemoryReader } from "./memory.ts"
import { parseOptions } from "./options.ts"

/** Entry with the index (and, in the "full" style, the rules too). Rendered as `<context key="basic-memory">`. */
export const INDEX_KEY = "basic-memory"
/** Entry with the rules in the "compact" style. Sorts after the index, as `openchamber.memory-rules` does. */
export const RULES_KEY = "basic-memory.rules"

type Context = Plugin.Context
type SessionID = Parameters<Context["session"]["get"]>[0]["sessionID"]

const log = (message: string, detail?: unknown) =>
  console.warn(`[basic-memory-context] ${message}`, ...(detail === undefined ? [] : [detail]))

export function createSync(ctx: Context, reader: MemoryReader, options: ReturnType<typeof parseOptions>) {
  // What this plugin last wrote per session, so an unchanged index is not written again.
  const written = new Map<string, { index?: string; rules?: string }>()

  const write = async (sessionID: SessionID, key: string, value: string | undefined, last: string | undefined, known: boolean) => {
    if (known && value === last) return
    if (value === undefined) await ctx.session.instructions.entry.remove({ sessionID, key })
    else await ctx.session.instructions.entry.put({ sessionID, key, value })
  }

  const agentOf = async (session: { agent?: string }) => {
    if (session.agent !== undefined) return session.agent
    // A session without its own agent runs the default one, which comes first.
    const agents = await ctx.agent.list()
    return agents.data[0]?.id
  }

  return async function sync(sessionID: SessionID): Promise<void> {
    try {
      const session = await ctx.session.get({ sessionID })
      const last = written.get(sessionID) ?? {}
      let next: { index?: string; rules?: string } = {}
      const skip =
        (session.parentID !== undefined && !options.childSessions) ||
        (options.excludeAgents.length > 0 && options.excludeAgents.includes((await agentOf(session)) ?? ""))
      if (!skip) {
        const memory = await reader.read(session.location.directory)
        for (const error of memory.errors) log(`could not read memory for ${sessionID}: ${error}`)
        // Nothing could be read at all: leave whatever the session already has.
        if (memory.index.global === null && memory.index.project === null) return
        const entries = build(options.style, memory.index, memory.storage, options.maxLength)
        next = { index: entries.index, rules: entries.rules }
      }
      // A fresh plugin knows nothing it wrote before, so it writes once per session; OpenCode ignores an unchanged value.
      const known = written.has(sessionID)
      await write(sessionID, INDEX_KEY, next.index, last.index, known)
      await write(sessionID, RULES_KEY, next.rules, last.rules, known)
      written.set(sessionID, next)
    } catch (error) {
      // Memory must never stop a prompt.
      log(`sync failed for ${sessionID}`, error)
    }
  }
}

export default {
  id: "basic-memory-context",
  async setup(ctx: Context) {
    const options = parseOptions(ctx.options as Readonly<Record<string, unknown>>)
    const reader = new MemoryReader(options)
    const sync = createSync(ctx, reader, options)

    // A prompt is admitted before its step reads instructions, so the first step already sees the entry.
    await ctx.session.hook("prompt", (event) => sync(event.sessionID))

    // Switching agents applies from the next step (excludeAgents).
    let stopped = false
    const events = ctx.event.subscribe({ types: ["session.agent.selected"] })
    const iterator = events[Symbol.asyncIterator]()
    void (async () => {
      while (!stopped) {
        const next = await iterator.next()
        if (next.done) return
        await sync(next.value.data.sessionID)
      }
    })().catch((error) => {
      if (!stopped) log("agent switch listener stopped", error)
    })

    return async () => {
      stopped = true
      await iterator.return?.()
    }
  },
} satisfies Plugin.Plugin
