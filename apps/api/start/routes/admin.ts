import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'
import { throttle } from '#start/limiter'

const AdminAssistantController = () => import('#controllers/admin_assistant_controller')

/**
 * The platform's own screens, outside any store: super users only. Pipo's
 * ratings (with the answers) and usage of every store.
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
}
