import type {
  AssistantModelChoice,
  AssistantProvider,
  AssistantSettingsInput,
} from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'

type Setup = {
  keys: Partial<Record<AssistantProvider, string>>
  models: AssistantModelChoice[]
  defaultModel: string | null
}

/**
 * The store's setup with a manager's changes. Pure. Removing a key removes
 * its models; the default always is one of the models (the first when it
 * isn't). Choosing a model of a provider without a key is refused (422).
 */
export function changedSetup(current: Setup, data: AssistantSettingsInput): Setup {
  const keys = { ...current.keys }
  for (const [provider, key] of Object.entries(data.keys ?? {}) as [
    AssistantProvider,
    string | null,
  ][]) {
    if (key) keys[provider] = key
    else delete keys[provider]
  }
  const sent = data.models?.map((model) => ({ ...model, id: `${model.provider}:${model.model}` }))
  if (sent?.some((model) => !keys[model.provider])) {
    throw new AppException(
      'Conecte o provedor (cole a chave) antes de escolher os modelos dele.',
      422,
      'E_ASSISTANT_KEY_REQUIRED'
    )
  }
  const models = (sent ?? current.models).filter((model) => keys[model.provider])
  const wanted = data.defaultModel === undefined ? current.defaultModel : data.defaultModel
  const defaultModel = models.find((model) => model.id === wanted)?.id ?? models[0]?.id ?? null
  return { keys, models, defaultModel }
}
