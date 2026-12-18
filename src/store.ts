import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { editNote, fileNameFor, memoryType, parseNote, renderNote, slugify, type MemoryType } from "./note.ts"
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
    private readonly folder: string,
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
