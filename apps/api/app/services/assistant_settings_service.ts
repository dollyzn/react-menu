import { inject } from '@adonisjs/core'
import type {
  AssistantProvider,
  AssistantSettings,
  AssistantSettingsInput,
  AssistantStatus,
} from '@react-menu/contracts'
import AppException from '#exceptions/app_exception'
import type Store from '#models/store'
import AssistantModels from '#assistant/models'
import { changedSetup } from '#assistant/settings'
import AssistantUsageService from '#services/assistant_usage_service'

/** The store's Pipo: whether he is on, the providers' keys and the chat's models. */
@inject()
export default class AssistantSettingsService {
  constructor(
    private models: AssistantModels,
    private usage: AssistantUsageService
  ) {}

  async status(store: Store): Promise<AssistantStatus> {
    const { models, defaultModel } = this.models.choices(store)
    return {
      enabled: this.models.enabled(store),
      models,
      defaultModel,
      usage: await this.usage.today(store.id),
    }
  }

  /** The store's setup as the settings show it (never the keys). */
  settings(store: Store): AssistantSettings {
    return {
      enabled: store.assistantEnabled,
      providers: store.assistantProviders,
      models: store.assistantModels ?? [],
      defaultModel: store.assistantDefaultModel,
    }
  }

  /** Managers connect providers (keys), choose the models of the chat and the default one. */
  async update(store: Store, data: AssistantSettingsInput) {
    const setup = changedSetup(
      {
        keys: store.assistantKeys,
        models: store.assistantModels ?? [],
        defaultModel: store.assistantDefaultModel,
      },
      data
    )
    store.merge({
      assistantKeys: setup.keys,
      assistantModels: setup.models,
      assistantDefaultModel: setup.defaultModel,
    })
    await store.save()
    return this.settings(store)
  }

  /** The models of the key typed in the settings, or of the saved one. */
  async availableModels(store: Store, input: { provider: AssistantProvider; apiKey?: string }) {
    const apiKey = input.apiKey || store.assistantKeys[input.provider]
    if (!apiKey) {
      throw new AppException(
        'Cole a chave para ver os modelos da conta.',
        422,
        'E_ASSISTANT_KEY_REQUIRED'
      )
    }
    return await this.models.listModels(input.provider, apiKey)
  }
}
