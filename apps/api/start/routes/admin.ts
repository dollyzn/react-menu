import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'
import { throttle } from '#start/limiter'

const AdminAssistantController = () => import('#controllers/admin_assistant_controller')
const AdminAnnouncementsController = () => import('#controllers/admin_announcements_controller')

/**
 * The platform's own screens, outside any store: super users only. Pipo's
 * ratings (with the answers) and usage of every store; announcements to
 * everyone who works in a store.
 */
export default function adminRoutes() {
  router
    .group(() => {
      router.get('/overview', [AdminAssistantController, 'overview']).as('overview')
      router.get('/usage', [AdminAssistantController, 'usage']).as('usage')
      router.get('/feedback', [AdminAssistantController, 'index']).as('feedback.index')
      router.get('/feedback/:id', [AdminAssistantController, 'show']).as('feedback.show')
      router.patch('/feedback/:id', [AdminAssistantController, 'update']).as('feedback.update')
      router.delete('/feedback/:id', [AdminAssistantController, 'destroy']).as('feedback.destroy')
    })
    .prefix('/admin/assistant')
    .as('admin.assistant')
    .use([middleware.auth(), throttle, middleware.superUser()])

  router
    .group(() => {
      router.get('/audience', [AdminAnnouncementsController, 'audience']).as('audience')
      router.post('/', [AdminAnnouncementsController, 'store']).as('store')
    })
    .prefix('/admin/announcements')
    .as('admin.announcements')
    .use([middleware.auth(), throttle, middleware.superUser()])
}
