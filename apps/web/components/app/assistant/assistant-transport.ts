import { DefaultChatTransport } from "ai";
import type { AssistantEffort, AssistantModelChoice } from "@react-menu/contracts";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { type AssistantUIMessage } from "@/lib/assistant";
import { type SessionContext } from "./prompt-input";

/**
 * The chat's connection to the API. The API keeps the conversation, so only
 * the newest message goes, with how hard to think and the screen the person
 * is on (also on the request the chat sends by itself after approvals).
 */
type Settings = { effort: AssistantEffort; page: string | null; model: string | null };

export class AssistantTransport extends DefaultChatTransport<AssistantUIMessage> {
  #settings: Settings = { effort: "fast", page: null, model: null };

  constructor(storeId: string) {
    super({
      api: `${getApiBaseUrl()}stores/${storeId}/assistant/chat`,
      credentials: "include",
      prepareSendMessagesRequest: ({ id, messages }) => ({
        body: {
          id,
          message: messages.at(-1),
          effort: this.#settings.effort,
          page: this.#settings.page ?? undefined,
          model: this.#settings.model ?? undefined,
        },
      }),
    });
  }

  configure(settings: Settings) {
    this.#settings = settings;
  }
}

/**
 * This conversation's tokens (every answer's, summed) and how full the
 * context is (the last answer's last call), against its model's window.
 */
export function sessionOf(messages: AssistantUIMessage[], models: AssistantModelChoice[], chosen: string | null): SessionContext {
  const tokens = { input: 0, output: 0, reasoning: 0, cachedInput: 0 };
  let contextTokens = 0;
  let lastModel: string | undefined;
  for (const message of messages) {
    const metadata = message.metadata;
    if (message.role !== "assistant" || !metadata?.tokens) continue;
    tokens.input += metadata.tokens.input;
    tokens.output += metadata.tokens.output;
    tokens.reasoning += metadata.tokens.reasoning;
    tokens.cachedInput += metadata.tokens.cachedInput;
    contextTokens = metadata.contextTokens ?? contextTokens;
    lastModel = metadata.model ?? lastModel;
  }
  const window = models.find((item) => item.id === (lastModel ?? chosen))?.contextWindow ?? null;
  return { tokens, contextTokens, contextWindow: window };
}
