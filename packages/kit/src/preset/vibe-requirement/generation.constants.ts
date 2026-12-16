import type {
  GenerationOptions,
  GenerationSkillKey,
  GenerationToolKey,
  PromptDocumentGuide,
  ResolvedGenerationCodeOptions,
  ResolvedGenerationOptions,
} from './generation.types'

export const DEFAULT_GENERATION_CODE_OPTIONS: ResolvedGenerationCodeOptions = {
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

export const DEFAULT_GENERATION_OPTIONS: ResolvedGenerationOptions = {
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

export const GENERATION_TOOL_NAMES_BY_KEY: Record<GenerationToolKey, string[]> =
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

export const GENERATION_SKILL_NAMES_BY_KEY: Record<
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

export const DISABLED_JS_DOC_VALIDATION_RULES = {
  ['jsdoc-check']: 'off',
}

export const EMPTY_DOCUMENT_GUIDE: PromptDocumentGuide = {
  firstOfAll: '',
}
