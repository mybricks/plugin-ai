export type GenerationCodeOptions = {
  generateJsDoc?: boolean
  generateTypeDefinitions?: boolean
  generateDataSource?: boolean
  generateSetup?: boolean
  /** 兼容旧配置；新逻辑优先使用 generateDataSource / generateSetup 分别控制。 */
  generateDataSourceSetup?: boolean
  generateRuntimeLogs?: boolean
  /** 首轮生成时避免手写 SVG 图标，优先保证页面主体生成速度。 */
  avoidInlineSvgIcons?: boolean
  /**
   * 本轮对话是否为 Figma 还原场景。
   * 为 true 时注入 Figma 静态基线保护提示词；为 false 时不注入。
   */
  hasFigmaLayout?: boolean
  /**
   * 当前项目配置的组件库标识，用于按需注入组件库专属的 Figma 替换代码示例。
   */
  componentLibrary?: string
}

export type GenerationToolKey =
  | 'mdContent'
  | 'excelData'
  | 'docContent'
  | 'docHtmlContent'
  | 'libSpec'
  | 'generateIcon'
  | 'generateCanvasImage'
  | 'cutoutImage'
  | 'askUserQuestion'
  | 'knowledgeRetrieve'

export type GenerationSkillKey =
  | 'iconGenerate'
  | 'designStyle'
  | 'designSpec'
  | 'knowledgeRetrieve'

export type GenerationOptions = {
  code?: GenerationCodeOptions
  tools?: Partial<Record<GenerationToolKey, boolean>>
  skills?: Partial<Record<GenerationSkillKey, boolean>>
}

export type ResolvedGenerationCodeOptions = Required<GenerationCodeOptions>

export type ResolvedGenerationOptions = {
  code: ResolvedGenerationCodeOptions
  tools: Record<GenerationToolKey, boolean>
  skills: Record<GenerationSkillKey, boolean>
}

export type PromptDocumentGuide = {
  dataSourceFirstOfAll?: string
  firstOfAll?: string
}

export type PageGenerationRuntimeItem = {
  name?: string
}

export type PageGenerationPlugin = {
  name: string
  promptTemplates: {
    name: string
    files: { path: string; content: string }[]
  }[]
}

export type ResolvePageGenerationRuntimeOptions<
  Tool extends PageGenerationRuntimeItem,
  Skill extends PageGenerationRuntimeItem,
> = {
  techStack?: 'react'
  generationOptions?: GenerationOptions
  validationRules?: Record<string, unknown>
  documentGuide?: PromptDocumentGuide
  staticPromptSections: unknown
  tools: Tool[]
  skills: Skill[]
}

export type ResolvedPageGenerationRuntime<
  Tool extends PageGenerationRuntimeItem,
  Skill extends PageGenerationRuntimeItem,
> = {
  promptSections: unknown
  validationRules?: Record<string, unknown>
  tools: Tool[]
  skills: Skill[]
  plugins?: PageGenerationPlugin[]
}
