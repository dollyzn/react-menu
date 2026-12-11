import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { transcribe } from 'ai'
import type Store from '#models/store'
import { fakeModelEnabled } from '#assistant/models'

/** The transcription models, by the provider whose key the store has. */
export const TRANSCRIPTION_MODELS = {
  openai: 'gpt-4o-mini-transcribe',
  google: 'gemini-3.5-transcribe',
} as const

export type TranscriptionProvider = keyof typeof TRANSCRIPTION_MODELS | 'fake'

/**
 * Customers' voice notes to text (ADR 0030), with the store's own OpenAI or
 * Google key (ADR 0023): Anthropic doesn't take audio. The menu's names go
 * as vocabulary ("catupiry", the house's pastries). Injected so tests and
 * development swap it; the fake reads the audio's bytes as its text.
 */
export default class Transcriber {
  providerFor(store: Store): TranscriptionProvider | null {
    const keys = store.assistantKeys ?? {}
    if (keys.openai) return 'openai'
    if (keys.google) return 'google'
    return fakeModelEnabled() ? 'fake' : null
  }

  /** The audio's text (may be empty) and the model that heard it ("openai:gpt-4o-mini-transcribe"). */
  async transcribe(
    store: Store,
    audio: Buffer,
    vocabulary: string[]
  ): Promise<{ text: string; model: string } | null> {
    const provider = this.providerFor(store)
    if (!provider) return null
    if (provider === 'fake')
      return { text: audio.toString('utf8').trim(), model: 'fake:transcricao' }

    const words = [...new Set(vocabulary)].slice(0, 100)
    const keys = store.assistantKeys
    const modelId = TRANSCRIPTION_MODELS[provider]
    const model =
      provider === 'openai'
        ? createOpenAI({ apiKey: keys.openai! }).transcription(modelId)
        : createGoogleGenerativeAI({ apiKey: keys.google! }).transcription(modelId)
    const result = await transcribe({
      model,
      audio,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(30_000),
      providerOptions:
        provider === 'openai'
          ? {
              openai: {
                language: 'pt',
                prompt: `Pedido de comida numa loja. Itens do cardápio: ${words.join(', ')}.`.slice(
                  0,
                  900
                ),
              },
            }
          : { google: { languageCodes: ['pt-BR'], customVocabulary: words } },
    })
    return { text: result.text.trim(), model: `${provider}:${modelId}` }
  }
}
