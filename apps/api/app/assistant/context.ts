import type { HttpContext } from '@adonisjs/core/http'
import AppException from '#exceptions/app_exception'
import Store from '#models/store'
import { uuidValidator } from '#validators/common'
import type { ToolContext } from '#assistant/types'

/**
 * Who is asking, where, for a request under `/stores/:storeId` (the chat,
 * the conversations, the ratings). `storeAccess` ran already; this keeps the
 * role for the tools.
 */
export async function toolContextOf({ params, auth }: HttpContext): Promise<ToolContext> {
  const storeId = await uuidValidator.validate(params.storeId)
  const user = auth.getUserOrFail()
  const [store, role] = await Promise.all([Store.findOrFail(storeId), user.storeRole(storeId)])
  if (!role) throw new AppException('Sem acesso a esta loja.', 403, 'E_FORBIDDEN')
  return { store, user, role }
}
