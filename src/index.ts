import type { Plugin } from "@opencode/plugin"
import { createMemoryActions } from "./actions.ts"
import { build, type MemoryIndex } from "./block.ts"
import { createMemoryCommands } from "./commands.ts"
import { createGuard } from "./guard.ts"
import { MemoryReader } from "./memory.ts"
import { parseOptions, type Options } from "./options.ts"
import { resolveProject } from "./source.ts"
import type { StorageInfo } from "./texts.ts"

/** Entry with the index (and, in the "full" style, the rules too). Rendered as `<context key="basic-memory">`. */
export const INDEX_KEY = "basic-memory"
/** Entry with the rules in the "compact" style. Sorts after the index, as `openchamber.memory-rules` does. */
export const RULES_KEY = "basic-memory.rules"

type Context = Plugin.Context
type SessionID = Parameters<Context["session"]["get"]>[0]["sessionID"]

const log = (message: string, detail?: unknown) =>
  console.warn(`[basic-memory-context] ${message}`, ...(detail === undefined ? [] : [detail]))

/** Adapted from OpenChamber's MEMORY_TOOL_DESCRIPTION (MIT, (c) Bohdan Triapitsyn). */
export const TOOL_DESCRIPTION = `Memory that persists across sessions, kept in Basic Memory. One fact per entry, under a title that names what it holds, so the session index tells when to read it: "PR lists: one or two sentences per PR", not "Reporting preferences". Save what code and docs do not show: the user's corrections and preferences, people and private context, a hard-won pointer; a project's decisions, rejected alternatives and deliberate "leave this as it is" only when it keeps no agent docs to put them in. Never one-off task state, secrets or credentials, or what the user asked you not to keep; what the user explicitly asks you to remember, save. Project scope holds what concerns this project, user scope what concerns the user in every project.

Actions:
- read: full text of one memory; requires title or memoryId
- list: titles, when the session index is missing, stale or cut short
- save: requires title, body, scope. Saving the same thing updates it; memoryId rewrites that entry, to correct one or merge several into it
- delete: for a memory that turned out wrong or obsolete; requires memoryId and scope`

export const TOOL_INPUT_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["list", "read", "save", "delete"], description: "Required" },
    scope: {
      type: "string",
      enum: ["user", "project", "global"],
      description:
        "user: about the user, every project. project: this codebase. Required for save and delete; read and list search both when omitted. global means user",
    },
    title: {
      type: "string",
      description: "As the session index spells it; prefer it over memoryId on read. On save: at most 60 characters, no date",
    },
    body: { type: "string", description: "On save: at most 2000 characters" },
    type: { type: "string", enum: ["fact", "preference", "reference"], description: "On save; default fact" },
    memoryId: { type: "string", description: "From list or save. On save rewrites that entry; required for delete" },
  },
  required: ["action"],
}

/** Sessions that get no memory context, and may not use the tool: child sessions unless allowed, and excluded agents. */
export function isMemoryOff(session: { parentID?: string }, agent: string | undefined, options: Options): boolean {
  if (session.parentID !== undefined && !options.childSessions) return true
  return options.excludeAgents.length > 0 && options.excludeAgents.includes(agent ?? "")
}

/**
 * Whether memory is off for a session. The agent (the session's own, else the first listed, the default one)
 * is only looked up when some agent is excluded, and not for a child session that is off anyway.
 */
export async function memoryOffFor(
  ctx: Context,
  options: Options,
  session: { parentID?: string; agent?: string },
): Promise<boolean> {
  const childOff = session.parentID !== undefined && !options.childSessions
  let agent: string | undefined
  if (options.excludeAgents.length > 0 && !childOff) {
    agent = session.agent ?? (await ctx.agent.list()).data[0]?.id
  }
  return isMemoryOff(session, agent, options)
}

export function createSync(ctx: Context, reader: MemoryReader, options: Options) {
  // What this plugin last wrote per session, so an unchanged index is not written again.
  const written = new Map<string, { index?: string; rules?: string }>()
  // Flagged notes already logged, so each one is reported once.
  const reported = new Set<string>()

  const reportFlagged = (index: MemoryIndex, storage: StorageInfo) => {
    const scopes = [
      { folder: storage.userFolder, titles: index.global },
      { folder: storage.projectFolder, titles: index.project },
    ]
    for (const { folder, titles } of scopes) {
      for (const entry of titles ?? []) {
        // The note's file when known (what the user opens), else its title.
        const key = entry.memoryId !== undefined ? `${folder}/${entry.memoryId}.md` : `${folder}/${entry.title}`
        if (!entry.flagged || reported.has(key)) continue
        reported.add(key)
        log(`held back by the injection filter: ${key}`)
      }
    }
  }

  const write = async (sessionID: SessionID, key: string, value: string | undefined, last: string | undefined, known: boolean) => {
    if (known && value === last) return
    if (value === undefined) await ctx.session.instructions.entry.remove({ sessionID, key })
    else await ctx.session.instructions.entry.put({ sessionID, key, value })
  }

  return async function sync(sessionID: SessionID): Promise<void> {
    try {
      const session = await ctx.session.get({ sessionID })
      const last = written.get(sessionID) ?? {}
      let next: { index?: string; rules?: string } = {}
      if (!(await memoryOffFor(ctx, options, session))) {
        const memory = await reader.read(session.location.directory)
        for (const error of memory.errors) log(`could not read memory for ${sessionID}: ${error}`)
        // Nothing could be read at all: leave whatever the session already has.
        if (memory.index.global === null && memory.index.project === null) return
        reportFlagged(memory.index, memory.storage)
        const entries = build(options.style, memory.index, memory.storage, options.maxLength, options.tool ? options.toolName : undefined)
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
    const registrations: Array<{ dispose: () => Promise<void> }> = []

    // The prompt hook and the listener come first: a memory tool that cannot be registered must not take the index down.
    // A prompt is admitted before its step reads instructions, so the first step already sees the entry.
    registrations.push(await ctx.session.hook("prompt", (event) => sync(event.sessionID)))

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

    if (options.tool) {
      const actions = createMemoryActions({
        stores: (directory) => reader.stores(directory),
        limits: { user: options.maxUserEntries, project: options.maxProjectEntries },
        onWrite: () => reader.invalidate(),
      })
      let toolRegistered = false
      try {
        registrations.push(
          await ctx.tool.transform((editor) =>
            editor.add({
              name: options.toolName,
              description: TOOL_DESCRIPTION,
              input: TOOL_INPUT_SCHEMA,
              execute: async (input, context) => {
                const session = await ctx.session.get({ sessionID: context.sessionID })
                if (isMemoryOff(session, context.agent, options)) throw new Error("Memory is off for this agent or session")
                const result = await actions(input, session.location.directory)
                return { content: JSON.stringify(result, null, 2) }
              },
            }),
          ),
        )
        toolRegistered = true
      } catch (error) {
        log(`memory tool not registered: ${error instanceof Error ? error.message : String(error)}`)
      }
      // The commands work through the memory tool: without it they are not offered.
      if (toolRegistered) {
        try {
          const commands = createMemoryCommands({
            toolName: options.toolName,
            maxLength: options.maxLength,
            session: (sessionID) => ctx.session.get({ sessionID: sessionID as SessionID }),
            memoryOff: (session) => memoryOffFor(ctx, options, session),
            stores: (directory) => reader.stores(directory),
            log,
            send: async ({ sessionID, text, description, delivery }) => {
              await ctx.session.synthetic({ sessionID: sessionID as SessionID, text, description, delivery })
            },
          })
          registrations.push(
            await ctx.command.transform((editor) =>
              commands.forEach((command) =>
                editor.add({
                  name: command.name,
                  description: command.description,
                  execute: (input) => command.execute({ sessionID: input.sessionID, prompt: input.prompt, delivery: input.delivery }),
                }),
              ),
            ),
          )
        } catch (error) {
          log(`memory commands not registered: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (options.guardBasicMemoryTools) {
        try {
          const guard = createGuard({
            folders: [options.userFolder, options.projectsFolder],
            // A failed lookup must not block a call with an unrelated error; the folders are still checked.
            project: () => resolveProject(options).then((project) => project.name, () => undefined),
            toolName: options.toolName,
          })
          registrations.push(await ctx.tool.hook("execute.before", guard))
        } catch (error) {
          log(`bm guard not registered: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    return async () => {
      stopped = true
      await iterator.return?.().catch(() => {})
      await Promise.allSettled(registrations.map((registration) => registration.dispose()))
    }
  },
} satisfies Plugin.Plugin
