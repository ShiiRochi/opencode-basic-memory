import { readFile, readdir, stat } from "node:fs/promises"
import path from "node:path"
import type { MemoryTitle } from "./block.ts"
import { frontmatterTitle, parseNote } from "./note.ts"
import type { Options } from "./options.ts"
import { run as defaultRun, type Run } from "./scope.ts"
import { isFlagged } from "./threats.ts"

export { frontmatterTitle }

export interface BasicMemoryProject {
  readonly name: string
  /** Folder of the project on this machine, when its notes are kept here. */
  readonly path: string | undefined
}

type ProjectConfig = string | { path?: unknown; mode?: unknown; local_sync_path?: unknown }

/** The Basic Memory project to read, from the options or Basic Memory's own config.json. */
export async function resolveProject(options: Options): Promise<BasicMemoryProject> {
  if (options.projectPath) {
    return { name: options.project ?? path.basename(options.projectPath), path: options.projectPath }
  }
  let config: { default_project?: unknown; projects?: Record<string, ProjectConfig> } = {}
  try {
    config = JSON.parse(await readFile(path.join(options.configDir, "config.json"), "utf8"))
  } catch (error) {
    if (!options.project) throw new Error(`cannot read Basic Memory config in ${options.configDir}: ${String(error)}`)
  }
  const name = options.project ?? (typeof config.default_project === "string" ? config.default_project : undefined)
  if (!name) throw new Error("no Basic Memory project: set the `project` option or a default project in Basic Memory")
  const entry = config.projects?.[name]
  if (typeof entry === "string") return { name, path: entry }
  if (entry && typeof entry === "object") {
    const local = entry.mode === undefined || entry.mode === "local"
    if (local && typeof entry.path === "string") return { name, path: entry.path }
    if (typeof entry.local_sync_path === "string") return { name, path: entry.local_sync_path }
  }
  return { name, path: undefined }
}

interface CachedFile {
  readonly mtimeMs: number
  readonly title: string
  readonly flagged: boolean
}

/** Titles of the notes under one folder of a project on disk; files that did not change are not read again. */
export class FileTitles {
  private readonly files = new Map<string, CachedFile>()

  async list(projectPath: string, folder: string): Promise<MemoryTitle[]> {
    const root = path.join(projectPath, folder)
    const found: MemoryTitle[] = []
    const walk = async (directory: string): Promise<void> => {
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" && directory === root) return
        throw error
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue
        const file = path.join(directory, entry.name)
        if (entry.isDirectory()) {
          await walk(file)
          continue
        }
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue
        const memoryId = path.relative(root, file).split(path.sep).join("/").replace(/\.md$/i, "")
        const info = await stat(file)
        const cached = this.files.get(file)
        if (cached && cached.mtimeMs === info.mtimeMs) {
          found.push({ title: cached.title, memoryId, updatedAt: info.mtimeMs, flagged: cached.flagged })
          continue
        }
        const text = await readFile(file, "utf8")
        const title = frontmatterTitle(text.slice(0, 8192)) ?? entry.name.replace(/\.md$/i, "")
        const flagged = isFlagged(parseNote(text).title ?? title, parseNote(text).body)
        this.files.set(file, { mtimeMs: info.mtimeMs, title, flagged })
        found.push({ title, memoryId, updatedAt: info.mtimeMs, flagged })
      }
    }
    await walk(root)
    return found
  }
}

interface CliNode {
  readonly type?: unknown
  readonly title?: unknown
  readonly name?: unknown
  readonly file_path?: unknown
  readonly note_type?: unknown
  readonly updated_at?: unknown
}

export interface CliNote {
  readonly title: string
  readonly filePath: string
  readonly noteType: string | undefined
  readonly updatedAt: number
}

/** The JSON of a `bm` answer; log lines before the first `{` are dropped. */
export function parseCliJson<T>(output: string): T {
  const start = output.indexOf("{")
  return JSON.parse(start > 0 ? output.slice(start) : output) as T
}

/** Notes from `bm tool find <folder> --name "*.md" --json`, page by page. */
export async function cliNotes(
  options: Pick<Options, "bm" | "timeoutMs">,
  project: string,
  folder: string,
  exec: Run = defaultRun,
): Promise<CliNote[]> {
  const [command, ...prefix] = options.bm
  const notes: CliNote[] = []
  for (let page = 1; page <= 50; page++) {
    const output = await exec(
      command!,
      [...prefix, "tool", "find", folder, "--name", "*.md", "--json", "--page-size", "100", "--page", String(page), "--project", project],
      { timeout: options.timeoutMs },
    )
    const result = parseCliJson<{ nodes?: CliNode[]; has_more?: unknown }>(output)
    for (const node of result.nodes ?? []) {
      if (node.type !== undefined && node.type !== "file") continue
      const title =
        typeof node.title === "string" && node.title.trim() !== ""
          ? node.title
          : typeof node.name === "string"
            ? node.name.replace(/\.md$/i, "")
            : undefined
      if (!title) continue
      const updatedAt = typeof node.updated_at === "string" ? Date.parse(node.updated_at) : NaN
      notes.push({
        title,
        filePath: typeof node.file_path === "string" ? node.file_path : typeof node.name === "string" ? `${folder}/${node.name}` : "",
        noteType: typeof node.note_type === "string" ? node.note_type : undefined,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      })
    }
    if (result.has_more !== true) break
  }
  return notes
}

/** Titles from `bm tool find <folder> --name "*.md" --json`, page by page. */
export async function cliTitles(
  options: Pick<Options, "bm" | "timeoutMs">,
  project: string,
  folder: string,
  exec: Run = defaultRun,
): Promise<MemoryTitle[]> {
  const prefix = folder + "/"
  return (await cliNotes(options, project, folder, exec)).map((note) => ({
    title: note.title,
    ...(note.filePath.startsWith(prefix) ? { memoryId: note.filePath.slice(prefix.length).replace(/\.md$/i, "") } : {}),
    updatedAt: note.updatedAt,
    flagged: isFlagged(note.title, ""),
  }))
}

/** Keeps CLI results for `ttl` and refreshes them in the background, so a prompt waits for the CLI only once. */
export class StaleCache<T> {
  private readonly entries = new Map<string, { at: number; value: T; pending?: Promise<T> }>()
  private readonly first = new Map<string, Promise<T>>()
  // Bumped by `invalidate`; a load that started before it must not store its (older) result.
  private generation = 0

  constructor(
    private readonly ttl: number,
    private readonly now: () => number = Date.now,
  ) {}

  async get(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.entries.get(key)
    if (entry) {
      if (this.now() - entry.at >= this.ttl && !entry.pending) {
        const generation = this.generation
        entry.pending = load()
          .then((value) => {
            if (generation === this.generation) this.entries.set(key, { at: this.now(), value })
            else entry.pending = undefined
            return value
          })
          .catch((error) => {
            entry.pending = undefined
            throw error
          })
        entry.pending.catch(() => {})
      }
      return entry.value
    }
    const waiting = this.first.get(key)
    if (waiting) return waiting
    const generation = this.generation
    const loading = load()
      .then((value) => {
        if (generation === this.generation) this.entries.set(key, { at: this.now(), value })
        return value
      })
      .finally(() => {
        if (this.first.get(key) === loading) this.first.delete(key)
      })
    this.first.set(key, loading)
    return loading
  }

  invalidate() {
    this.entries.clear()
    this.first.clear()
    this.generation += 1
  }
}
