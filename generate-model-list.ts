/**
 * Generates a sorted list of models by context window from the opencode.jsonc config.
 * 
 * Reads model configuration dynamically from .opencode/opencode.jsonc
 * Handles all providers: ollama, nvidia, openrouter-fallback, opencode-go
 * Sorts models by context window descending
 * Groups models by source/provider for display
 * Includes fallback logic for models without explicit context windows
 */

import * as fs from 'fs'
import * as path from 'path'

interface ModelConfig {
  id: string
  name: string
  [key: string]: any
}

interface ProviderConfig {
  npm?: string
  name: string
  options?: {
    baseURL?: string
  }
  apiKey?: string
  models: Record<string, ModelConfig>
  [key: string]: any
}

interface ContextLimit {
  context: number
  output?: number
  input?: number
}

interface ModelWithProvider {
  model: ModelConfig
  provider: string
  modelId: string
  contextWindow?: number
}

function main() {
  // Read the opencode.jsonc file - path is relative to the project root
  const opencodeJsoncPath = '/Users/alexshapiro/starworld/CodeNomad/.opencode/opencode.jsonc'

  if (!fs.existsSync(opencodeJsoncPath)) {
    console.error(`❌ Error: opencode.jsonc not found at ${opencodeJsoncPath}`)
    process.exit(1)
  }

  const configContent = fs.readFileSync(opencodeJsoncPath, 'utf-8')
  const config = JSON.parse(configContent) as any

  // Extract the providers object
  const providers = config.provider || {}

  // Collect all models from all providers
  const allModels: ModelWithProvider[] = []

  for (const [providerName, providerConfig] of Object.entries(providers)) {
    const models = providerConfig.models || {}

    for (const [modelId, modelConfig] of Object.entries(models)) {
      // Extract context window from either `limit.context` or `context.context`
      let contextWindow: number | undefined

      if (modelConfig.limit && modelConfig.limit.context !== undefined) {
        contextWindow = modelConfig.limit.context
      } else if (modelConfig.context && modelConfig.context.context !== undefined) {
        contextWindow = modelConfig.context.context
      }

      allModels.push({
        model: modelConfig,
        provider: providerName,
        modelId: modelId,
        contextWindow: contextWindow !== undefined ? contextWindow : undefined,
      })
    }
  }

  // Sort models: those with context first (by context size descending), then without
  const modelsWithContext = allModels.filter(m => m.contextWindow !== undefined)
    .sort((a, b) => (b.contextWindow ?? 0) - (a.contextWindow ?? 0))

  const modelsWithoutContext = allModels.filter(m => m.contextWindow === undefined)

  // Group models without context by provider
  const modelsWithoutContextByProvider: Record<string, ModelWithProvider[]> = {}
  for (const model of modelsWithoutContext) {
    if (!modelsWithoutContextByProvider[model.provider]) {
      modelsWithoutContextByProvider[model.provider] = []
    }
    modelsWithoutContextByProvider[model.provider].push(model)
  }

  // Display results
  console.log('========================================')
  console.log('CodeNomad Model Configuration Analysis')
  console.log('========================================')
  console.log('')

  // Count total models
  const totalModels = allModels.length
  console.log(`Total models found: ${totalModels}`)
  console.log(`Models with explicit context windows: ${modelsWithContext.length}`)
  console.log(`Models without explicit context: ${modelsWithoutContext.length}`)
  console.log('')

  // Group models with context by context window size
  const contextWindowGroups: Record<number, ModelWithProvider[]> = {}
  for (const model of modelsWithContext) {
    const ctx = model.contextWindow!
    if (!contextWindowGroups[ctx]) {
      contextWindowGroups[ctx] = []
    }
    contextWindowGroups[ctx].push(model)
  }

  // Sort groups by context window size descending
  const sortedContextSizes = Object.keys(contextWindowGroups)
    .sort((a, b) => Number(b) - Number(a))

  console.log('--- Models with Explicit Context Windows (sorted descending) ---')
  for (const size of sortedContextSizes) {
    const models = contextWindowGroups[size]
    const providerLabels = models
      .map(m => ` ${m.provider}/${m.modelId}`)
      .join('')
    console.log(`Context window: ${size} tokens${providerLabels}`)
    for (const m of models) {
      const modelName = m.model.name || m.model.id
      console.log(`  - ${modelName}`)
    }
  }
  console.log('')

  // Display models without explicit context, grouped by provider
  console.log('--- Models Without Explicit Context Windows (grouped by provider) ---')
  const sortedProvidersWithoutContext = Object.keys(modelsWithoutContextByProvider).sort()
  for (const provider of sortedProvidersWithoutContext) {
    const models = modelsWithoutContextByProvider[provider]
    const modelNames = models
      .map(m => m.model.name || m.model.id)
      .join(', ')
    console.log(`\n${provider}:`)
    for (const m of models) {
      console.log(`  - ${m.model.name || m.modelId} (${m.model.id})`)
    }
  }
  console.log('')

  // Summary
  console.log('--- Summary ---')
  console.log(`Models with explicit context windows: ${modelsWithContext.length}`)
  console.log(`Models without explicit context windows: ${modelsWithoutContext.length}`)

  // Count how many have context in each size range
  const sizeRanges: Record<string, number> = {
    '32K+': 0,
    '16K-32K': 0,
    '8K-16K': 0,
    '4K-8K': 0,
    'Under 4K': 0,
    'No context': 0,
  }

  for (const model of allModels) {
    if (model.contextWindow !== undefined) {
      if (model.contextWindow >= 32768) sizeRanges['32K+']++
      else if (model.contextWindow >= 16384) sizeRanges['16K-32K']++
      else if (model.contextWindow >= 8192) sizeRanges['8K-16K']++
      else if (model.contextWindow >= 4096) sizeRanges['4K-8K']++
      else sizeRanges['Under 4K']++
    } else {
      sizeRanges['No context']++
    }
  }

  for (const [range, count] of Object.entries(sizeRanges)) {
    console.log(`  ${range}: ${count} models`)
  }

  console.log('')
  console.log('========================================')
}

// Run the main function
main()