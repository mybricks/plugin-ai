import architecture from './base/architecture.md'
import examples from './base/examples.md'
import figmaStaticBaselineProtection from './base/figmaStaticBaselineProtection.md'
import figmaStaticBaselineProtectionExamplesMui from './base/examples-mui.md'
import firstOfAll from './base/firstOfAll.md'
import projectStructure from './base/projectStructure.md'
import dataSourceArchitecture from './features/dataSource/architecture.md'
import dataSourceExamples from './features/dataSource/examples.md'
import dataSourceProjectStructure from './features/dataSource/projectStructure.md'
import initialIconStrategyFirstOfAll from './features/initialIconStrategy/firstOfAll.md'
import jsDocExamples from './features/jsDoc/examples.md'
import jsDocFirstOfAll from './features/jsDoc/firstOfAll.md'
import runtimeLoggingArchitecture from './features/runtimeLogging/architecture.md'
import runtimeLoggingExamples from './features/runtimeLogging/examples.md'
import setupArchitecture from './features/setup/architecture.md'
import setupExamples from './features/setup/examples.md'
import setupProjectStructure from './features/setup/projectStructure.md'
import typeDefinitionsArchitecture from './features/typeDefinitions/architecture.md'

export default {
  base: {
    firstOfAll,
    figmaStaticBaselineProtection,
    figmaStaticBaselineProtectionExamplesMui,
    projectStructure,
    architecture,
    examples,
  },
  features: {
    dataSource: {
      projectStructure: dataSourceProjectStructure,
      architecture: dataSourceArchitecture,
      examples: dataSourceExamples,
    },
    initialIconStrategy: {
      firstOfAll: initialIconStrategyFirstOfAll,
    },
    setup: {
      projectStructure: setupProjectStructure,
      architecture: setupArchitecture,
      examples: setupExamples,
    },
    jsDoc: {
      firstOfAll: jsDocFirstOfAll,
      examples: jsDocExamples,
    },
    typeDefinitions: {
      architecture: typeDefinitionsArchitecture,
    },
    runtimeLogging: {
      architecture: runtimeLoggingArchitecture,
      examples: runtimeLoggingExamples,
    },
  },
}
