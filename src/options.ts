import os from "node:os"
import path from "node:path"
import type { Style } from "./block.ts"

export type Source = "auto" | "files" | "cli"

export interface Options {
  /** Basic Memory project with the notes. Default: `default_project` from Basic Memory's config.json. */
  readonly project: string | undefined
  /** Folder of that project with notes about the user. */
  readonly userFolder: string
  /** Folder with one subfolder per code project. */
  readonly projectsFolder: string
  /** Code project folder name by the absolute path of its main worktree; overrides the name taken from the path. */
  readonly projectIds: Readonly<Record<string, string>>
  /** Where titles come from: the Markdown files on disk, the `bm` CLI, or files when the project is local. */
  readonly source: Source
  /** Path to the project folder on disk; skips reading Basic Memory's config.json. */
  readonly projectPath: string | undefined
  /** Basic Memory config folder. Default: $BASIC_MEMORY_CONFIG_DIR, then ~/.basic-memory. */
  readonly configDir: string
  /** Command that runs the Basic Memory CLI. */
  readonly bm: readonly string[]
  /** How long CLI results are reused before they are read again in the background. */
  readonly cacheTtlMs: number
  /** Longest wait for one CLI call. */
  readonly timeoutMs: number
  /** Texts as in OpenChamber 2.5 ("full", one entry) or 2.10 ("compact", rules and index apart). */
  readonly style: Style
  /** Character limit of the index entry. */
  readonly maxLength: number
  /** Agents whose sessions get no memory context. */
  readonly excludeAgents: readonly string[]
  /** Also give memory to child sessions, such as subagents. */
  readonly childSessions: boolean
  /** Register the memory tool and point the session texts at it. Off only for `false`. */
  readonly tool: boolean
  /** Name of the memory tool; letters, digits, `_` and `-`, up to 64 characters. */
  readonly toolName: string
  /** Most entries in the user scope; `save` of a new entry past this is refused. */
  readonly maxUserEntries: number
  /** Most entries in one project scope. */
  readonly maxProjectEntries: number
  /** Refuse `bm_*` writes into the memory folders, so entries go through the tool. Off only for `false`. */
  readonly guardBasicMemoryTools: boolean
}

const string = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)
const number = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback
const cap = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : fallback
const folder = (value: unknown, fallback: string) => (string(value) ?? fallback).replace(/^\/+|\/+$/g, "")

const expandHome = (value: string) => (value === "~" || value.startsWith("~/") ? path.join(os.homedir(), value.slice(1)) : value)

export function parseOptions(raw: Readonly<Record<string, unknown>> | undefined, env = process.env): Options {
  const input = raw ?? {}
  const source = input.source === "files" || input.source === "cli" ? input.source : "auto"
  const style = input.style === "compact" ? "compact" : "full"
  const bm = Array.isArray(input.bm)
    ? input.bm.filter((part): part is string => typeof part === "string" && part !== "")
    : string(input.bm)
      ? [string(input.bm)!]
      : ["bm"]
  const projectIds: Record<string, string> = {}
  if (input.projectIds && typeof input.projectIds === "object") {
    for (const [key, value] of Object.entries(input.projectIds as Record<string, unknown>)) {
      const id = string(value)
      if (id) projectIds[path.resolve(expandHome(key))] = id
    }
  }
  const configDir = string(input.configDir) ?? string(env.BASIC_MEMORY_CONFIG_DIR) ?? path.join(os.homedir(), ".basic-memory")
  const projectPath = string(input.projectPath)
  return {
    project: string(input.project),
    userFolder: folder(input.userFolder, "memory/user"),
    projectsFolder: folder(input.projectsFolder, "memory/projects"),
    projectIds,
    source,
    projectPath: projectPath ? path.resolve(expandHome(projectPath)) : undefined,
    configDir: path.resolve(expandHome(configDir)),
    bm: bm.length > 0 ? bm : ["bm"],
    cacheTtlMs: number(input.cacheTtlMs, 60_000),
    timeoutMs: number(input.timeoutMs, 20_000),
    style,
    maxLength: number(input.maxLength, 8000) || 8000,
    excludeAgents: Array.isArray(input.excludeAgents)
      ? input.excludeAgents.filter((agent): agent is string => typeof agent === "string")
      : [],
    childSessions: input.childSessions === true,
    tool: input.tool !== false,
    toolName: typeof input.toolName === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(input.toolName) ? input.toolName : "memory",
    maxUserEntries: cap(input.maxUserEntries, 60),
    maxProjectEntries: cap(input.maxProjectEntries, 200),
    guardBasicMemoryTools: input.guardBasicMemoryTools !== false,
  }
}
