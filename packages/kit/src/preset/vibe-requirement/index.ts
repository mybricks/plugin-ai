// Copied from @ks-aicode/agent-presets scenes/page. Keep prompt text and
// generation behavior aligned with the source when updating this preset.
import type { CodeAgentPlugin } from '../../../../agent/src'
import type { CanvasNodeReader } from '../common/canvas-context'
import promptSections from './prompts/react/index'

export * from './runtime'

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

type PageGenerationPlugin = {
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
  componentRuntime?: { createCanvasPlugin: typeof createVibeRequirementCanvasPlugin }
}

const DEFAULT_GENERATION_CODE_OPTIONS: ResolvedGenerationCodeOptions = {
  generateJsDoc: false,
  generateTypeDefinitions: false,
  generateDataSource: false,
  generateSetup: false,
  generateDataSourceSetup: false,
  generateRuntimeLogs: false,
  avoidInlineSvgIcons: false,
  hasFigmaLayout: false,
  componentLibrary: '',
}

const DEFAULT_GENERATION_OPTIONS: ResolvedGenerationOptions = {
  code: DEFAULT_GENERATION_CODE_OPTIONS,
  tools: {
    mdContent: true,
    excelData: true,
    docContent: false,
    docHtmlContent: false,
    libSpec: false,
    generateIcon: false,
    generateCanvasImage: false,
    cutoutImage: false,
    askUserQuestion: true,
    knowledgeRetrieve: false,
  },
  skills: {
    iconGenerate: false,
    designStyle: false,
    designSpec: false,
    knowledgeRetrieve: false,
  },
}

export const FULL_GENERATION_OPTIONS: GenerationOptions = {
  code: {
    generateJsDoc: true,
    generateTypeDefinitions: true,
    generateDataSource: true,
    generateSetup: true,
    generateDataSourceSetup: true,
    generateRuntimeLogs: true,
    avoidInlineSvgIcons: false,
  },
  tools: {
    mdContent: true,
    excelData: true,
    docContent: true,
    docHtmlContent: true,
    libSpec: true,
    generateIcon: true,
    generateCanvasImage: true,
    cutoutImage: true,
    askUserQuestion: true,
    knowledgeRetrieve: true,
  },
  skills: {
    iconGenerate: true,
    designStyle: true,
    designSpec: true,
    knowledgeRetrieve: true,
  },
}

const GENERATION_TOOL_NAMES_BY_KEY: Record<GenerationToolKey, string[]> =
  {
    mdContent: ['get_md_content'],
    excelData: ['get_excel_data'],
    docContent: ['get_doc_content'],
    docHtmlContent: ['get_doc_html_content'],
    libSpec: ['get_lib_spec'],
    generateIcon: ['generate_icon'],
    generateCanvasImage: ['generate_image'],
    cutoutImage: ['cutout_image'],
    askUserQuestion: ['ask_questions'],
    knowledgeRetrieve: [
      'query_lifeservice_fullchain',
      'query_hongru_knowledge_retrieve',
    ],
  }

const GENERATION_SKILL_NAMES_BY_KEY: Record<
  GenerationSkillKey,
  string[]
> = {
  iconGenerate: ['icon-generate'],
  designStyle: ['creative-design-style'],
  designSpec: ['design-spec'],
  knowledgeRetrieve: [
    'lifeservice-fullchain-proxy',
    'hongru-knowledge-retrieval',
  ],
}

const DISABLED_JS_DOC_VALIDATION_RULES = {
  ['jsdoc-check']: 'off',
}

export function resolveGenerationOptions(
  options?: GenerationOptions,
): ResolvedGenerationOptions {
  const codeOptions = {
    ...DEFAULT_GENERATION_OPTIONS.code,
    ...FULL_GENERATION_OPTIONS.code,
    ...options?.code,
  }
  if (options?.code?.generateDataSourceSetup != null) {
    // 兼容旧的合并开关；后续新配置应使用 generateDataSource / generateSetup 分别控制。
    codeOptions.generateDataSource =
      options.code.generateDataSource ?? options.code.generateDataSourceSetup
    codeOptions.generateSetup =
      options.code.generateSetup ?? options.code.generateDataSourceSetup
  }
  codeOptions.generateDataSourceSetup =
    codeOptions.generateDataSource && codeOptions.generateSetup

  return {
    code: codeOptions,
    tools: {
      ...DEFAULT_GENERATION_OPTIONS.tools,
      ...FULL_GENERATION_OPTIONS.tools,
      ...options?.tools,
    },
    skills: {
      ...DEFAULT_GENERATION_OPTIONS.skills,
      ...FULL_GENERATION_OPTIONS.skills,
      ...options?.skills,
    },
  }
}

export function isGenerationToolEnabled(
  options: ResolvedGenerationOptions,
  key: GenerationToolKey,
) {
  return options.tools[key]
}

export function isGenerationSkillEnabled(
  options: ResolvedGenerationOptions,
  key: GenerationSkillKey,
) {
  return options.skills[key]
}

function findGenerationKeyByName<T extends string>(
  name: string | undefined,
  namesByKey: Record<T, string[]>,
): T | undefined {
  if (!name) {
    return undefined
  }
  return Object.entries(namesByKey).find(([, names]) =>
    (names as string[]).includes(name),
  )?.[0] as T | undefined
}

export function filterGenerationToolsByName<T extends { name?: string }>(
  options: ResolvedGenerationOptions,
  tools: T[],
): T[] {
  return tools.filter(tool => {
    const key = findGenerationKeyByName(tool.name, GENERATION_TOOL_NAMES_BY_KEY)
    return key ? isGenerationToolEnabled(options, key) : true
  })
}

export function filterGenerationSkillsByName<T extends { name?: string }>(
  options: ResolvedGenerationOptions,
  skills: T[],
): T[] {
  return skills.filter(skill => {
    const key = findGenerationKeyByName(
      skill.name,
      GENERATION_SKILL_NAMES_BY_KEY,
    )
    return key ? isGenerationSkillEnabled(options, key) : true
  })
}

export function buildGenerationValidationRules(
  validationRules: Record<string, unknown> | undefined,
  _options: ResolvedGenerationCodeOptions,
) {
  return {
    ...validationRules,
    // 简化注释只保留 title、summary，旧校验仍要求 type 和行为字段；
    // 注释生成与旧校验解耦，开启生成时也保持关闭，避免 Agent 被要求补回复杂内容。
    ...DISABLED_JS_DOC_VALIDATION_RULES,
  }
}

type GenerationCodeOptionKey = keyof ResolvedGenerationCodeOptions
type ReactDevelopGuideTarget =
  | 'firstOfAll'
  | 'projectStructure'
  | 'architecture'
  | 'examples'

const REACT_WEB_DEVELOP_GUIDE_FEATURE_CONFIG: Array<{
  option: GenerationCodeOptionKey
  target: ReactDevelopGuideTarget
  content: string
}> = [
  {
    option: 'generateJsDoc',
    target: 'firstOfAll',
    content: promptSections.developeGuide.features.jsDoc.firstOfAll,
  },
  {
    option: 'generateJsDoc',
    target: 'examples',
    content: promptSections.developeGuide.features.jsDoc.examples,
  },
  {
    option: 'avoidInlineSvgIcons',
    target: 'firstOfAll',
    content:
      promptSections.developeGuide.features.initialIconStrategy.firstOfAll,
  },
  {
    option: 'generateTypeDefinitions',
    target: 'architecture',
    content: promptSections.developeGuide.features.typeDefinitions.architecture,
  },
  {
    option: 'generateDataSource',
    target: 'projectStructure',
    content: promptSections.developeGuide.features.dataSource.projectStructure,
  },
  {
    option: 'generateDataSource',
    target: 'architecture',
    content: promptSections.developeGuide.features.dataSource.architecture,
  },
  {
    option: 'generateDataSource',
    target: 'examples',
    content: promptSections.developeGuide.features.dataSource.examples,
  },
  {
    option: 'generateSetup',
    target: 'projectStructure',
    content: promptSections.developeGuide.features.setup.projectStructure,
  },
  {
    option: 'generateSetup',
    target: 'architecture',
    content: promptSections.developeGuide.features.setup.architecture,
  },
  {
    option: 'generateSetup',
    target: 'examples',
    content: promptSections.developeGuide.features.setup.examples,
  },
  {
    option: 'generateRuntimeLogs',
    target: 'architecture',
    content: promptSections.developeGuide.features.runtimeLogging.architecture,
  },
  {
    option: 'generateRuntimeLogs',
    target: 'examples',
    content: promptSections.developeGuide.features.runtimeLogging.examples,
  },
]

function appendFeatureSections(
  baseContent: string,
  target: ReactDevelopGuideTarget,
  options: ResolvedGenerationCodeOptions,
) {
  return [
    baseContent,
    ...REACT_WEB_DEVELOP_GUIDE_FEATURE_CONFIG.filter(
      featureSection =>
        featureSection.target === target && options[featureSection.option],
    ).map(featureSection => featureSection.content),
  ]
    .filter(Boolean)
    .join('\n\n')
}

function buildReactDocumentGuide(
  options: ResolvedGenerationCodeOptions,
  documentGuide?: PromptDocumentGuide,
) {
  // 空字符串显式覆盖 kit 默认规范，避免合并时带回 requirement.md。
  return {
    firstOfAll: options.generateJsDoc ? promptSections.documentGuide.base : '',
    ...documentGuide,
    requirementGuide: '',
  }
}

export function buildReactPromptSections(
  options: ResolvedGenerationCodeOptions,
  documentGuide?: PromptDocumentGuide,
) {
  // React Web prompt 使用“稳定基座 + 可选能力片段”拼接；全开时语义接近 master，裁剪时只少对应片段。
  // 新增可选能力时优先在 features 下建独立目录并补充配置表，避免在 builder 中堆叠不可维护的字符串替换。
  const { base } = promptSections.developeGuide

  // Figma 静态基线保护提示词仅在 hasFigmaLayout 为 true 时注入。
  // 组件库专属示例按 componentLibrary 条件追加，
  let figmaProtectionSection = ''
  if (options.hasFigmaLayout) {
    figmaProtectionSection = base.figmaStaticBaselineProtection
    if (options.componentLibrary === 'mui') {
      figmaProtectionSection += `\n\n${base.figmaStaticBaselineProtectionExamplesMui}`
    }
  }

  const firstOfAllBase = figmaProtectionSection
    ? `${base.firstOfAll}\n\n${figmaProtectionSection}`
    : base.firstOfAll

  return {
    ...promptSections,
    developeGuide: {
      title: '绘制原型指南',
      firstOfAll: appendFeatureSections(firstOfAllBase, 'firstOfAll', options),
      architectureTitle: '原型架构',
      architectureSection: [
        '### 原型代码目录',
        appendFeatureSections(
          base.projectStructure,
          'projectStructure',
          options,
        ),
        appendFeatureSections(base.architecture, 'architecture', options),
      ].join('\n\n'),
      examplesSection: appendFeatureSections(
        base.examples,
        'examples',
        options,
      ),
    },
    documentGuide: buildReactDocumentGuide(options, documentGuide),
  }
}

function isReactWebTechStack(techStack?: string) {
  return !['kds', 'react-native'].includes(techStack ?? 'react')
}

function uniqueItemsByName<T extends PageGenerationRuntimeItem>(
  items: T[],
): T[] {
  const names = new Set<string | undefined>()
  return items.filter(item => {
    if (names.has(item.name)) {
      return false
    }
    names.add(item.name)
    return true
  })
}

// Existing hosts still call this factory. The development guide now owns the canvas context.
export function createVibeRequirementCanvasPlugin(_getCanvasNodes: CanvasNodeReader): CodeAgentPlugin {
  return { name: 'vibe-requirement-canvas-context' }
}

/**
 * 做页面生成策略的唯一组装入口。
 *
 * website 与 aicode-agents 各自创建运行时 Tool/Skill 实例，但不得各自实现
 * React Web 首轮/追问的裁剪、去重和技术栈分支；否则两端会随配置演进产生行为漂移。
 * 修改时必须同时验证浏览器与服务端传入相同候选能力时得到相同的最终 name 列表。
 */
export function resolvePageGenerationRuntime<
  Tool extends PageGenerationRuntimeItem,
  Skill extends PageGenerationRuntimeItem,
>({
  techStack,
  generationOptions,
  validationRules,
  documentGuide,
  staticPromptSections,
  tools,
  skills,
}: ResolvePageGenerationRuntimeOptions<
  Tool,
  Skill
>): ResolvedPageGenerationRuntime<Tool, Skill> {
  const resolvedGenerationOptions = resolveGenerationOptions(generationOptions)
  const reactWeb = isReactWebTechStack(techStack)
  const resolvedPromptSections = reactWeb
    ? buildReactPromptSections(resolvedGenerationOptions.code, documentGuide)
    : staticPromptSections

  return {
    promptSections: resolvedPromptSections,
    componentRuntime: { createCanvasPlugin: createVibeRequirementCanvasPlugin },
    validationRules: reactWeb
      ? buildGenerationValidationRules(
          validationRules,
          resolvedGenerationOptions.code,
        )
      : validationRules,
    tools: uniqueItemsByName(
      reactWeb
        ? filterGenerationToolsByName(resolvedGenerationOptions, tools)
        : tools,
    ),
    skills: uniqueItemsByName(
      reactWeb
        ? filterGenerationSkillsByName(resolvedGenerationOptions, skills)
        : skills,
    ),
  }
}
