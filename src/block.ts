import { COMPACT, FULL, type StorageInfo, type Texts } from "./texts.ts"

export interface MemoryTitle {
  readonly title: string
  /** Last change, in milliseconds. */
  readonly updatedAt: number
}

export interface MemoryIndex {
  /** Notes about the user; `null` when that scope could not be read. */
  readonly global: ReadonlyArray<MemoryTitle> | null
  /** Notes about the current project; `null` when that scope could not be read. */
  readonly project: ReadonlyArray<MemoryTitle> | null
}

export type Style = "full" | "compact"

/** Instruction entry values to write. `undefined` means the entry is removed. */
export interface Entries {
  readonly index: string | undefined
  readonly rules: string | undefined
}

export const MAX_LENGTH = 8000
const OMITTED_NOTE_RESERVE = 120

const titleLines = (entries: ReadonlyArray<MemoryTitle>) =>
  entries
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((entry) => `- ${entry.title.replace(/\s+/g, " ").trim()}`)

/**
 * The titles, newest first, under "About the user" and "About this project", cut to `budget` characters the way
 * OpenChamber cuts them: once one title does not fit, every older title is left out too.
 */
const sections = (index: MemoryIndex, budget: number, texts: Texts, storage: StorageInfo) => {
  const scopes = [
    { heading: "### About the user", lines: titleLines(index.global ?? []) },
    { heading: "### About this project", lines: titleLines(index.project ?? []) },
  ].filter((scope) => scope.lines.length > 0)
  let left = budget - OMITTED_NOTE_RESERVE - scopes.reduce((sum, scope) => sum + scope.heading.length + 4, 0)
  let omitted = 0
  const rendered = scopes
    .map((scope) => {
      const kept: string[] = []
      for (const line of scope.lines) {
        if (line.length + 1 > left) {
          left = 0
          omitted += 1
          continue
        }
        kept.push(line)
        left -= line.length + 1
      }
      return kept.length > 0 ? `${scope.heading}\n\n${kept.join("\n")}` : ""
    })
    .filter(Boolean)
  return [...rendered, ...(omitted > 0 ? [texts.omitted(omitted, storage)] : [])]
}

const truncate = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, max - 1)}…\n\n(truncated)`)

const isEmpty = (index: MemoryIndex) => (index.global ?? []).length === 0 && (index.project ?? []).length === 0
const isComplete = (index: MemoryIndex) => index.global !== null && index.project !== null

/** One entry with the rules and the index, as OpenChamber 2.5 writes `openchamber.memory`. */
export function buildFull(index: MemoryIndex, storage: StorageInfo, max = MAX_LENGTH): Entries {
  const guidance = FULL.guidance(storage)
  if (isEmpty(index)) {
    return { index: isComplete(index) ? `${guidance}\n\n${FULL.empty}` : guidance, rules: undefined }
  }
  const preamble = [guidance, FULL.titlesIntro].join("\n\n")
  const body = [preamble, ...sections(index, max - preamble.length, FULL, storage)].join("\n\n")
  return { index: truncate(body, max), rules: undefined }
}

/** Two entries, as OpenChamber 2.10 writes `openchamber.memory-rules` and `openchamber.memory`. */
export function buildCompact(index: MemoryIndex, storage: StorageInfo, max = MAX_LENGTH): Entries {
  const rules = [COMPACT.guidance(storage), COMPACT.titlesIntro].join("\n\n")
  if (isEmpty(index)) return { index: isComplete(index) ? COMPACT.empty : undefined, rules }
  return { index: truncate(sections(index, max, COMPACT, storage).join("\n\n"), max), rules }
}

export function build(style: Style, index: MemoryIndex, storage: StorageInfo, max = MAX_LENGTH): Entries {
  return style === "compact" ? buildCompact(index, storage, max) : buildFull(index, storage, max)
}
