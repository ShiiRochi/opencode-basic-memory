import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { editNote, fileNameFor, memoryType, parseNote, renderNote, slugify, type MemoryType } from "./note.ts"
import type { Options } from "./options.ts"
import { run as defaultRun, type Run } from "./scope.ts"
import { cliNotes, parseCliJson } from "./source.ts"
import { isFlagged } from "./threats.ts"

export type Scope = "user" | "project"

export interface MemoryEntry {
  readonly memoryId: string
  readonly title: string
  readonly body: string
  readonly type: MemoryType
  readonly createdAt: number
  readonly updatedAt: number
  readonly flagged: boolean
}

export interface ScopeStore {
  /** Identifies the scope folder, for locking. */
  readonly key: string
  readonly hasBodies: boolean
  /** The folder of the scope inside the Basic Memory project. */
  readonly folder: string
  /** Newest first. */
  list(): Promise<MemoryEntry[]>
  read(memoryId: string): Promise<MemoryEntry | undefined>
  create(input: { title: string; body: string; type: MemoryType }): Promise<MemoryEntry>
  rewrite(memoryId: string, change: { title?: string; body?: string; type?: MemoryType }): Promise<MemoryEntry | undefined>
  remove(memoryId: string): Promise<boolean>
}

const tails = new Map<string, Promise<unknown>>()

/** Runs `run` after every earlier call with the same key has finished; a failed run does not block the next. */
export function withLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const result = (tails.get(key) ?? Promise.resolve()).then(run)
  const tail = result.catch(() => {})
  tails.set(key, tail)
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key)
  })
  return result
}

function code(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code
}

/** Memory entries kept as notes in one folder of a Basic Memory project on disk. */
export class FileScopeStore implements ScopeStore {
  readonly hasBodies = true
  readonly key: string
  private readonly root: string

  constructor(
    projectPath: string,
    readonly folder: string,
    private readonly projectName: string,
  ) {
    this.root = path.resolve(projectPath, folder)
    this.key = this.root
  }

  /** The file of a memoryId, or undefined when it would lie outside the scope folder. */
  private fileOf(memoryId: string): string | undefined {
    const file = path.resolve(this.root, memoryId + ".md")
    const relative = path.relative(this.root, file)
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return undefined
    return file
  }

  private entry(memoryId: string, file: string, text: string, info: { birthtimeMs: number; mtimeMs: number }): MemoryEntry {
    const note = parseNote(text)
    const title = note.title ?? path.basename(file).replace(/\.md$/i, "")
    return {
      memoryId,
      title,
      body: note.body,
      type: memoryType(note.type),
      createdAt: info.birthtimeMs || info.mtimeMs,
      updatedAt: info.mtimeMs,
      flagged: isFlagged(title, note.body),
    }
  }

  async list(): Promise<MemoryEntry[]> {
    const found: MemoryEntry[] = []
    const walk = async (directory: string): Promise<void> => {
      let entries
      try {
        entries = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        if (code(error) === "ENOENT" && directory === this.root) return
        throw error
      }
      for (const item of entries) {
        if (item.name.startsWith(".")) continue
        const file = path.join(directory, item.name)
        if (item.isDirectory()) {
          await walk(file)
          continue
        }
        if (!item.isFile() || !item.name.toLowerCase().endsWith(".md")) continue
        const memoryId = path.relative(this.root, file).split(path.sep).join("/").replace(/\.md$/i, "")
        const [text, info] = await Promise.all([readFile(file, "utf8"), stat(file)])
        found.push(this.entry(memoryId, file, text, info))
      }
    }
    await walk(this.root)
    return found.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async read(memoryId: string): Promise<MemoryEntry | undefined> {
    const file = this.fileOf(memoryId)
    if (!file) return undefined
    try {
      const [text, info] = await Promise.all([readFile(file, "utf8"), stat(file)])
      if (!info.isFile()) return undefined
      return this.entry(memoryId, file, text, info)
    } catch (error) {
      if (code(error) === "ENOENT" || code(error) === "ENOTDIR" || code(error) === "EISDIR") return undefined
      throw error
    }
  }

  async create(input: { title: string; body: string; type: MemoryType }): Promise<MemoryEntry> {
    await mkdir(this.root, { recursive: true })
    const text = renderNote({
      title: input.title,
      type: input.type,
      permalink: `${this.projectName}/${this.folder}/${slugify(input.title)}`,
      body: input.body,
    })
    const base = fileNameFor(input.title)
    for (let n = 1; ; n++) {
      const memoryId = n === 1 ? base : `${base} (${n})`
      const file = this.fileOf(memoryId)
      if (!file) throw new Error(`invalid memory title: ${input.title}`)
      try {
        await writeFile(file, text, { flag: "wx" })
      } catch (error) {
        if (code(error) === "EEXIST") continue
        throw error
      }
      return this.entry(memoryId, file, text, await stat(file))
    }
  }

  async rewrite(
    memoryId: string,
    change: { title?: string; body?: string; type?: MemoryType },
  ): Promise<MemoryEntry | undefined> {
    const file = this.fileOf(memoryId)
    if (!file) return undefined
    let current
    try {
      current = await readFile(file, "utf8")
    } catch (error) {
      if (code(error) === "ENOENT" || code(error) === "ENOTDIR" || code(error) === "EISDIR") return undefined
      throw error
    }
    const text = editNote(current, change)
    await writeFile(file, text)
    return this.entry(memoryId, file, text, await stat(file))
  }

  async remove(memoryId: string): Promise<boolean> {
    const file = this.fileOf(memoryId)
    if (!file) return false
    try {
      const info = await stat(file)
      if (!info.isFile()) return false
      await rm(file)
      return true
    } catch (error) {
      if (code(error) === "ENOENT" || code(error) === "ENOTDIR") return false
      throw error
    }
  }
}

/** A failed `bm` call with the command line it ran, so the echo in its message can be told from bm's own words. */
class CliCallError extends Error {
  constructor(
    readonly cause: unknown,
    readonly argv: string,
  ) {
    super(cause instanceof Error ? cause.message : String(cause))
  }
}

/** True when the CLI said the note is missing; the echoed command line ("Command failed: <argv>") is not searched. */
function notFound(error: unknown): boolean {
  let text = error instanceof Error ? error.message : String(error)
  if (error instanceof CliCallError && error.argv) text = text.split(error.argv).join("")
  return /not_found|no note matches|note not found/i.test(text)
}

/** Memory entries kept as notes in one folder of a Basic Memory project, reached through the `bm` CLI (cloud projects). */
export class CliScopeStore implements ScopeStore {
  readonly hasBodies = false
  readonly key: string

  constructor(
    private readonly options: Pick<Options, "bm" | "timeoutMs">,
    private readonly project: string,
    readonly folder: string,
    private readonly exec: Run = defaultRun,
  ) {
    this.key = `cli:${project}:${folder}`
  }

  private async call(args: string[]): Promise<string> {
    const [command, ...prefix] = this.options.bm
    const full = [...prefix, "tool", ...args, "--project", this.project]
    try {
      return await this.exec(command!, full, { timeout: this.options.timeoutMs })
    } catch (error) {
      throw new CliCallError(error, [command!, ...full].join(" "))
    }
  }

  /** The note path of a memoryId, or undefined when it would lie outside the scope folder. */
  private pathOf(memoryId: string): string | undefined {
    if (memoryId.trim() === "" || memoryId.includes("\\") || memoryId.includes("\0")) return undefined
    if (memoryId.startsWith("/") || /^[a-zA-Z]:/.test(memoryId)) return undefined
    if (memoryId.split("/").some((part) => part === ".." || part === "." || part === "")) return undefined
    return `${this.folder}/${memoryId}.md`
  }

  private entry(memoryId: string, content: string, fallbackTitle: string, at: number): MemoryEntry {
    const note = parseNote(content)
    const title = note.title ?? fallbackTitle
    return { memoryId, title, body: note.body, type: memoryType(note.type), createdAt: at, updatedAt: at, flagged: isFlagged(title, note.body) }
  }

  async list(): Promise<MemoryEntry[]> {
    const prefix = this.folder + "/"
    const notes = await cliNotes(this.options, this.project, this.folder, this.exec)
    return notes
      .filter((note) => note.filePath.startsWith(prefix) && note.filePath.toLowerCase().endsWith(".md"))
      .map((note) => ({
        memoryId: note.filePath.slice(prefix.length).replace(/\.md$/i, ""),
        title: note.title,
        body: "",
        type: memoryType(note.noteType),
        createdAt: note.updatedAt,
        updatedAt: note.updatedAt,
        flagged: isFlagged(note.title, ""),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  private async content(memoryId: string, file: string): Promise<{ content: string; title: string | undefined; at: number } | undefined> {
    let output: string
    try {
      output = await this.call(["read", file, "--include-frontmatter", "--json"])
    } catch (error) {
      if (notFound(error)) return undefined
      throw error
    }
    const result = parseCliJson<{ content?: unknown; title?: unknown; updated_at?: unknown }>(output)
    if (typeof result.content !== "string") return undefined
    const at = typeof result.updated_at === "string" ? Date.parse(result.updated_at) : NaN
    return {
      content: result.content,
      title: typeof result.title === "string" ? result.title : undefined,
      at: Number.isFinite(at) ? at : Date.now(),
    }
  }

  async read(memoryId: string): Promise<MemoryEntry | undefined> {
    const file = this.pathOf(memoryId)
    if (!file) return undefined
    const found = await this.content(memoryId, file)
    if (!found) return undefined
    return this.entry(memoryId, found.content, found.title ?? memoryId.split("/").pop()!, found.at)
  }

  async create(input: { title: string; body: string; type: MemoryType }): Promise<MemoryEntry> {
    const output = await this.call([
      "write", "--title", input.title, "--directory", this.folder, "--note-type", input.type, "--content", input.body, "--json",
    ])
    const filePath = parseCliJson<{ file_path?: unknown }>(output).file_path
    const prefix = this.folder + "/"
    const memoryId =
      typeof filePath === "string" && filePath.startsWith(prefix) ? filePath.slice(prefix.length).replace(/\.md$/i, "") : fileNameFor(input.title)
    const now = Date.now()
    return {
      memoryId,
      title: input.title,
      body: input.body.trim(),
      type: input.type,
      createdAt: now,
      updatedAt: now,
      flagged: isFlagged(input.title, input.body),
    }
  }

  async rewrite(
    memoryId: string,
    change: { title?: string; body?: string; type?: MemoryType },
  ): Promise<MemoryEntry | undefined> {
    const file = this.pathOf(memoryId)
    if (!file) return undefined
    const found = await this.content(memoryId, file)
    if (!found) return undefined
    const text = editNote(found.content, change)
    await this.call(["write", "--identifier", file, "--overwrite", "--content", text, "--json"])
    return this.entry(memoryId, text, found.title ?? memoryId.split("/").pop()!, Date.now())
  }

  async remove(memoryId: string): Promise<boolean> {
    const file = this.pathOf(memoryId)
    if (!file) return false
    try {
      await this.call(["delete", "--identifier", file, "--json"])
      return true
    } catch (error) {
      if (notFound(error)) return false
      throw error
    }
  }
}
