import router from '@adonisjs/core/services/router'
import { frontOfHouse, managersOnly } from '#routes/store/shared'

const WhatsAppController = () => import('#controllers/whatsapp_controller')
const WhatsAppConversationsController = () =>
  import('#controllers/whatsapp_conversations_controller')

/** The store's WhatsApp number (ADR 0025): managers only. */
export default function registerStoreWhatsAppRoutes() {
  router
    .group(() => {
      router.get('/', [WhatsAppController, 'show']).as('show')
      router.post('/', [WhatsAppController, 'connect']).as('connect')
      router.post('/refresh', [WhatsAppController, 'refresh']).as('refresh')
      router.put('/settings', [WhatsAppController, 'updateSettings']).as('settings')
      router.get('/messages', [WhatsAppController, 'messages']).as('messages')
      router.get('/attendant', [WhatsAppConversationsController, 'status']).as('attendant')
      router.delete('/', [WhatsAppController, 'disconnect']).as('disconnect')
    })
    .prefix('/whatsapp')
    .as('stores.whatsapp')
    .use(managersOnly)
}

/**
 * The store's WhatsApp conversations with the attendant (ADR 0030): front
 * of house, who answer the customers a person has to see.
 */
export function registerStoreConversationRoutes() {
  router
    .group(() => {
      router.get('/', [WhatsAppConversationsController, 'index']).as('index')
      router.get('/:conversationId', [WhatsAppConversationsController, 'show']).as('show')
      router.post('/:conversationId/pause', [WhatsAppConversationsController, 'pause']).as('pause')
      router
        .post('/:conversationId/resume', [WhatsAppConversationsController, 'resume'])
        .as('resume')
      router
        .post('/:conversationId/messages', [WhatsAppConversationsController, 'reply'])
        .as('reply')
      router
        .post('/:conversationId/messages/:messageId/retry', [
          WhatsAppConversationsController,
          'retry',
        ])
        .as('retry')
      router
        .post('/:conversationId/attachments', [WhatsAppConversationsController, 'attach'])
        .as('attach')
      router
        .get('/:conversationId/attachments/:messageId', [
          WhatsAppConversationsController,
          'attachment',
        ])
        .as('attachment')
      router.post('/:conversationId/seen', [WhatsAppConversationsController, 'seen']).as('seen')
      router
        .post('/:conversationId/unread', [WhatsAppConversationsController, 'unread'])
        .as('unread')
      router
        .post('/:conversationId/archive', [WhatsAppConversationsController, 'archive'])
        .as('archive')
      router
        .post('/:conversationId/unarchive', [WhatsAppConversationsController, 'unarchive'])
        .as('unarchive')
      router
        .get('/:conversationId/media/:messageId', [WhatsAppConversationsController, 'media'])
        .as('media')
      router
        .post('/:conversationId/copilot', [WhatsAppConversationsController, 'copilot'])
        .as('copilot')
    })
    .prefix('/conversations')
    .as('stores.conversations')
    .use(frontOfHouse)
}
