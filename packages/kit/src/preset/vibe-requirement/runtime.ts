import type { PageGenerationRuntimeItem } from './generation.types'

export const PAGE_CODE_GENERATION_STATUS_RULE =
  '每次完成代码生成后，必须调用 check-status 检查当前项目状态，确认没有错误。'

export const PAGE_USER_MESSAGE_RULES = PAGE_CODE_GENERATION_STATUS_RULE

export type PageAppConfig = {
  viewports?: unknown[]
  breakpoints?: unknown[]
}

export type ResolvePageTechStackRuntimeOptions = {
  techStack?: 'react'
  fullStackAppPromptSection?: unknown
}

export type PageTechStackRuntime = {
  staticPromptSections: Record<string, unknown>
  entryFile: string
  mode: 'prototype'
  mybricksPrompt: unknown
}

export const PAGE_SCENE_TOOL_NAME_BY_KEY = {
  generateIcon: 'generate_icon',
  renderFeedback: 'get_render_feedback',
  understandImage: 'understand_image',
} as const

export function isPageReactWebTechStack(techStack?: string) {
  return !['kds', 'react-native'].includes(techStack ?? 'react')
}

export function isPageSceneToolEnabled<ToolKey extends string>(
  sceneTools: Partial<Record<ToolKey, boolean>> | undefined,
  toolKey: ToolKey,
) {
  return sceneTools === undefined || !!sceneTools[toolKey]
}

export function formatPageAppConfig(appConfig: PageAppConfig | null) {
  if (!appConfig) {
    return [
      '<app-config>',
      '当前项目没有 app.config.ts 文件；根据用户需求判断是否需要多端适配。若用户只需要单端开发，仅配置一个对应的 viewports，并将 breakpoints 设置为空数组。',
      '</app-config>',
    ].join('\n')
  }

  const sections = [
    [
      '<视口配置>',
      'viewports 表示设计态可切换的画布宽度，仅用于预览和运行容器宽度控制，不代表需要生成媒体查询；viewports 是必填项，至少包含一个视口。',
      appConfig.viewports?.length
        ? JSON.stringify(appConfig.viewports, null, 2)
        : '当前 viewports 为空，这是无效配置；必须至少声明一个视口。',
      '</视口配置>',
    ].join('\n'),
    [
      '<断点配置>',
      'breakpoints 表示需要生成媒体查询的断点规则，是必填项但可以为空数组。只有 breakpoints 非空时，才允许在 less 中生成 @media 代码；breakpoints 为空数组时，禁止生成 @media 代码。',
      'breakpoints[].id 是断点规则唯一标识，宽度适配场景建议与 viewports[].id 保持一致；breakpoints[].media 表示媒体查询条件，如 { maxWidth: 480 } 对应 @media (max-width: 480px)。',
      appConfig.breakpoints?.length
        ? JSON.stringify(appConfig.breakpoints, null, 2)
        : '当前 breakpoints 为空数组，请直接按当前视口编写默认样式，不要编写媒体查询。',
      '</断点配置>',
    ].join('\n'),
  ]

  return ['<app-config>', sections.join('\n\n'), '</app-config>'].join('\n')
}

export function buildPageUserContextMessages(
  techStack: string | undefined,
  appConfig: PageAppConfig | null,
  runtimeContext?: unknown,
) {
  return (
    isPageReactWebTechStack(techStack)
      ? [formatPageAppConfig(appConfig), runtimeContext]
      : [runtimeContext]
  ).filter(Boolean)
}

export function resolvePageTechStackRuntime(
  _options: ResolvePageTechStackRuntimeOptions = {},
): PageTechStackRuntime {
  return {
    staticPromptSections: {},
    entryFile: 'index.tsx',
    mode: 'prototype',
    mybricksPrompt: null,
  }
}

export function filterPageSceneItems<
  Item extends PageGenerationRuntimeItem,
  ToolKey extends string,
>(
  items: Item[],
  nameByToolKey: Partial<Record<ToolKey, string>>,
  sceneTools?: Partial<Record<ToolKey, boolean>>,
) {
  return items.filter(item => {
    const toolKey = Object.entries(nameByToolKey).find(
      ([, name]) => name === item.name,
    )?.[0] as ToolKey | undefined
    return !toolKey || isPageSceneToolEnabled(sceneTools, toolKey)
  })
}
