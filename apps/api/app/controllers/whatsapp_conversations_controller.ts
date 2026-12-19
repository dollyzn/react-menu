import type { HttpContext } from '@adonisjs/core/http'
import { readFile } from 'node:fs/promises'
import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import { created, messageOnly, ok, updated } from '#helpers/api_response'
import { parsePagination } from '#helpers/query_string_parser'
import { CONVERSATIONS_MAX_PER_PAGE } from '#repositories/whatsapp_conversation_repository'
import Store from '#models/store'
import WhatsAppConversationService from '#services/whatsapp_conversation_service'
import { storeExistValidator, uuidValidator } from '#validators/common'
import {
  conversationArchiveValidator,
  conversationAttachmentValidator,
  conversationCopilotValidator,
  conversationListValidator,
  conversationMediaValidator,
  conversationReplyValidator,
} from '#validators/whatsapp'

/** A kept file's extension by its type, for its download name. */
function extensionOf(mimeType: string) {
  const type = mimeType.split(';')[0].trim()
  const known: Record<string, string> = {
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/amr': 'amr',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  }
  return known[type] ?? 'bin'
}

/** The store's WhatsApp conversations with the attendant (ADR 0030): front of house. */
@inject()
export default class WhatsAppConversationsController {
  constructor(private conversations: WhatsAppConversationService) {}

  /** By their last message, paginated; `filter` human/unread/archived, `search` by name or phone. */
  async index({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const query = await conversationListValidator.validate(request.qs())
    const { page, perPage } = parsePagination(request.qs())
    const { data, meta } = await this.conversations.list(storeId, {
      filter: query.filter ?? (query.human ? 'human' : 'all'),
      search: query.search,
      page,
      perPage: perPage && Math.min(perPage, CONVERSATIONS_MAX_PER_PAGE),
    })
    return ok(data, meta)
  }

  async show({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.detail(store, id))
  }

  /** A person answers from the panel: the bot steps aside in this conversation. */
  async reply({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const input = await conversationReplyValidator.validate(request.all())
    const store = await Store.findOrFail(storeId)
    const message = await this.conversations.reply(
      store,
      id,
      auth.getUserOrFail(),
      input,
      request.header('idempotency-key') ?? null
    )
    return created(message, 'Mensagem enviada.')
  }

  /** A person sends a photo or a document (multipart `file`, `caption`). */
  async attach({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const { file, caption, replyTo } = await conversationAttachmentValidator.validate({
      file: request.file('file'),
      caption: request.input('caption'),
      replyTo: request.input('replyTo') || undefined,
    })
    const store = await Store.findOrFail(storeId)
    const message = await this.conversations.attach(
      store,
      id,
      auth.getUserOrFail(),
      {
        bytes: await readFile(file.tmpPath!),
        extname: file.extname ?? '',
        filename: file.clientName,
      },
      caption || null,
      request.header('idempotency-key') ?? null,
      replyTo ?? null
    )
    return created(message, 'Arquivo enviado.')
  }

  /** A file the store sent: photos inline, documents as a download with their name. */
  async attachment({ params, response }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const messageId = await uuidValidator.validate(params.messageId)
    const file = await this.conversations.attachmentOf(storeId, id, messageId)
    const inline = file.safe && file.mimeType.startsWith('image/')
    response.header('Content-Type', inline ? file.mimeType : 'application/octet-stream')
    response.header(
      'Content-Disposition',
      inline ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`
    )
    response.header('X-Content-Type-Options', 'nosniff')
    response.header('Cache-Control', 'private, max-age=86400, immutable')
    response.header('Content-Length', String(file.bytes.length))
    return response.send(file.bytes)
  }

  /** A reply that didn't go, sent again (the same content). */
  async retry({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const messageId = await uuidValidator.validate(params.messageId)
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.retryReply(store, id, messageId))
  }

  /**
   * A customer's audio or photo (kept 30 days). Private: the store's
   * session only; served as itself only when it's an audio or a photo.
   */
  async media({ params, request, response }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const { messageId } = await conversationMediaValidator.validate(params)
    const media = await this.conversations.mediaOf(storeId, id, messageId)
    // `?download=1` saves it (the panel's "Baixar áudio": `download` doesn't work across origins).
    const download = request.input('download') === '1'
    const filename = `whatsapp-${messageId}.${extensionOf(media.mimeType)}`
    response.header('Content-Type', media.safe ? media.mimeType : 'application/octet-stream')
    response.header(
      'Content-Disposition',
      media.safe && !download ? 'inline' : `attachment; filename="${filename}"`
    )
    response.header('X-Content-Type-Options', 'nosniff')
    response.header('Cache-Control', 'private, max-age=86400, immutable')
    response.header('Content-Length', String(media.bytes.length))
    return response.send(media.bytes)
  }

  /** Pipo reads the conversation for the person answering (summary, next step, replies). */
  async copilot({ params, request, auth }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const input = await conversationCopilotValidator.validate(request.all())
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.copilot(store, id, auth.getUserOrFail(), input))
  }

  /** Opened by someone of the store: no longer unread. */
  async seen({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    await this.conversations.seen(storeId, id)
    return messageOnly('Conversa vista.')
  }

  /** Unread again for the team. */
  async unread({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return updated(await this.conversations.unread(storeId, id), 'Marcada como não lida.')
  }

  /** Off the inbox until the customer writes again. */
  async archive({ params, request }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    const { seenUpTo } = await conversationArchiveValidator.validate(request.all())
    const seen = seenUpTo ? DateTime.fromISO(seenUpTo) : null
    const summary = await this.conversations.archive(storeId, id, seen?.isValid ? seen : null)
    return updated(
      summary,
      summary.archived
        ? 'Conversa arquivada.'
        : 'O cliente escreveu agora: a conversa ficou na lista.'
    )
  }

  async unarchive({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return updated(await this.conversations.unarchive(storeId, id), 'Conversa desarquivada.')
  }

  /** A person takes the conversation: the bot keeps quiet. */
  async pause({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return updated(await this.conversations.pause(storeId, id), 'Atendimento automático pausado.')
  }

  async resume({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const id = await uuidValidator.validate(params.conversationId)
    return updated(await this.conversations.resume(storeId, id), 'Atendimento automático de volta.')
  }

  /** Managers: the attendant's models, audios and usage (the settings). */
  async status({ params }: HttpContext) {
    const storeId = await storeExistValidator.validate(params.storeId)
    const store = await Store.findOrFail(storeId)
    return ok(await this.conversations.status(store))
  }
}
