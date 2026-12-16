import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import NotificationService from '#services/notification_service'
import { announcementValidator } from '#validators/notification'
import { created, ok } from '#helpers/api_response'

/** Super users: a platform announcement to everyone who works in a store (the bell, plus push and e-mail by each one's preferences). */
@inject()
export default class AdminAnnouncementsController {
  constructor(private notifications: NotificationService) {}

  /** How many people an announcement reaches now. */
  async audience() {
    return ok({ recipients: await this.notifications.announcementAudience() })
  }

  async store({ request }: HttpContext) {
    const { title, body, url } = await request.validateUsing(announcementValidator)
    const recipients = await this.notifications.announce({ title, body, ...(url && { url }) })
    return created({ recipients }, 'Aviso enviado')
  }
}
