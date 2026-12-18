import { COMPACT, FULL, toolTexts, type StorageInfo, type Texts } from "./texts.ts"

export interface MemoryTitle {
  readonly title: string
  /** File name (without extension) inside the scope folder, when known; names the note in the server log. */
  readonly memoryId?: string
  /** Last change, in milliseconds. */
  readonly updatedAt: number
  /** Set when the entry looks like a prompt injection; such titles never reach the index. */
  readonly flagged?: boolean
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

const unflagged = (index: MemoryIndex): MemoryIndex => ({
  global: index.global && index.global.filter((entry) => !entry.flagged),
  project: index.project && index.project.filter((entry) => !entry.flagged),
})

const flaggedCount = (index: MemoryIndex) =>
  [...(index.global ?? []), ...(index.project ?? [])].filter((entry) => entry.flagged).length

/** One line that tells the agent (and through it the user) that notes exist but are not shown. Empty when none are flagged. */
const heldBackLine = (count: number, toolName: string | undefined): string => {
  if (count === 0) return ""
  const one = count === 1
  const head = `${count} memory ${one ? "note is" : "notes are"} held back because ${one ? "it reads" : "they read"} as instructions`
  return toolName
    ? `${head}; \`${toolName}\` list marks ${one ? "it" : "them"} flagged.`
    : `${head}; see the server log.`
}

const withHeldBack = (text: string, line: string) => (line ? `${text}\n\n${line}` : text)

const isEmpty = (index: MemoryIndex) => (index.global ?? []).length === 0 && (index.project ?? []).length === 0
const isComplete = (index: MemoryIndex) => index.global !== null && index.project !== null

/** One entry with the rules and the index, as OpenChamber 2.5 writes `openchamber.memory`. */
export function buildFull(
  source: MemoryIndex,
  storage: StorageInfo,
  max = MAX_LENGTH,
  toolName?: string,
): Entries {
  const FULL_TEXTS = toolName ? toolTexts("full", toolName) : FULL
  const index = unflagged(source)
  const held = heldBackLine(flaggedCount(source), toolName)
  const guidance = FULL_TEXTS.guidance(storage)
  if (isEmpty(index)) {
    const text = isComplete(index) ? `${guidance}\n\n${FULL_TEXTS.empty}` : guidance
    return { index: withHeldBack(text, held), rules: undefined }
  }
  const room = max - (held ? held.length + 2 : 0)
  const preamble = [guidance, FULL_TEXTS.titlesIntro].join("\n\n")
  const body = [preamble, ...sections(index, room - preamble.length, FULL_TEXTS, storage)].join("\n\n")
  return { index: withHeldBack(truncate(body, room), held), rules: undefined }
}

/** Two entries, as OpenChamber 2.10 writes `openchamber.memory-rules` and `openchamber.memory`. */
export function buildCompact(
  source: MemoryIndex,
  storage: StorageInfo,
  max = MAX_LENGTH,
  toolName?: string,
): Entries {
  const texts = toolName ? toolTexts("compact", toolName) : COMPACT
  const index = unflagged(source)
  const held = heldBackLine(flaggedCount(source), toolName)
  const rules = [texts.guidance(storage), texts.titlesIntro].join("\n\n")
  if (isEmpty(index)) return { index: isComplete(index) ? withHeldBack(texts.empty, held) : undefined, rules }
  const room = max - (held ? held.length + 2 : 0)
  return { index: withHeldBack(truncate(sections(index, room, texts, storage).join("\n\n"), room), held), rules }
}

export function build(
  style: Style,
  index: MemoryIndex,
  storage: StorageInfo,
  max = MAX_LENGTH,
  toolName?: string,
): Entries {
  return style === "compact" ? buildCompact(index, storage, max, toolName) : buildFull(index, storage, max, toolName)
}
