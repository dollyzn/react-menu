import AppException from '#exceptions/app_exception'
import AssistantConversation from '#models/assistant_conversation'

/** Pipo's conversations: one person's, in one store. */
export default class AssistantConversationRepository {
  /** Another person's or another store's conversation doesn't exist for you (404). */
  async findOwnInStore(storeId: string, userId: string, id: string) {
    const row = await AssistantConversation.query().where({ id, storeId, userId }).first()
    if (!row) throw new AppException('Conversa não encontrada.', 404, 'E_NOT_FOUND')
    return row
  }
}
