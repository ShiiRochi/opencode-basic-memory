import type { MemoryIndex, MemoryTitle } from "./block.ts"
import type { Options } from "./options.ts"
import { projectId, projectRoot, run as defaultRun, type Run } from "./scope.ts"
import { cliTitles, FileTitles, resolveProject, StaleCache } from "./source.ts"
import type { StorageInfo } from "./texts.ts"

export interface MemoryRead {
  readonly index: MemoryIndex
  readonly storage: StorageInfo
  /** Problems met while reading; a scope that failed is `null` in the index. */
  readonly errors: readonly string[]
}

export interface MemoryReaderDeps {
  readonly run?: Run
  readonly now?: () => number
}

export class MemoryReader {
  private readonly files = new FileTitles()
  private readonly cli: StaleCache<MemoryTitle[]>
  private readonly roots = new Map<string, Promise<string>>()
  private readonly exec: Run

  constructor(
    private readonly options: Options,
    deps: MemoryReaderDeps = {},
  ) {
    this.exec = deps.run ?? defaultRun
    this.cli = new StaleCache(options.cacheTtlMs, deps.now)
  }

  private root(directory: string) {
    let root = this.roots.get(directory)
    if (!root) {
      root = projectRoot(directory, this.exec)
      this.roots.set(directory, root)
    }
    return root
  }

  async read(directory: string): Promise<MemoryRead> {
    const errors: string[] = []
    const root = await this.root(directory)
    const id = projectId(root, this.options.projectIds)
    const userFolder = this.options.userFolder
    const projectFolder = `${this.options.projectsFolder}/${id}`
    let project: Awaited<ReturnType<typeof resolveProject>>
    try {
      project = await resolveProject(this.options)
    } catch (error) {
      errors.push(String(error instanceof Error ? error.message : error))
      return {
        index: { global: null, project: null },
        storage: { project: this.options.project ?? "<default project>", userFolder, projectFolder },
        errors,
      }
    }
    const storage: StorageInfo = { project: project.name, userFolder, projectFolder }
    const useFiles = this.options.source === "files" || (this.options.source === "auto" && project.path !== undefined)
    const load = (folder: string): Promise<MemoryTitle[]> => {
      if (useFiles) {
        if (!project.path) return Promise.reject(new Error(`Basic Memory project "${project.name}" has no local folder`))
        return this.files.list(project.path, folder)
      }
      return this.cli.get(`${project.name}\u0000${folder}`, () => cliTitles(this.options, project.name, folder, this.exec))
    }
    const settle = (folder: string) =>
      load(folder).catch((error: unknown) => {
        errors.push(`${folder}: ${error instanceof Error ? error.message : String(error)}`)
        return null
      })
    const [global, local] = await Promise.all([settle(userFolder), settle(projectFolder)])
    return { index: { global, project: local }, storage, errors }
  }
}
