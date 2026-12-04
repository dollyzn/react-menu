import AssistantConversation from '#models/assistant_conversation'

/** Pipo's conversations: one person's, in one store. */
export default class AssistantConversationRepository {
  /** Another person's or another store's conversation doesn't exist for you. */
  async findOwnInStore(storeId: string, userId: string, id: string) {
    return await AssistantConversation.query().where({ id, storeId, userId }).first()
  }
}
