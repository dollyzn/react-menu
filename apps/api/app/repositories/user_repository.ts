import User from '#models/user'
import type { ModelAdapterOptions, ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import AppException from '#exceptions/app_exception'
import { whereLikeAnyColumn } from '#helpers/list_filter_query'
import type {
  UserFindOptions,
  UserListOptions,
  UserPreloadKey,
  UserPreloadOption,
} from '#types/user_query'

function resolveUserPreloadKeys(preload: UserPreloadOption | undefined): UserPreloadKey[] {
  if (preload === false) return []
  if (preload === true || preload === undefined) return ['stores']
  return preload
}

function applyUserPreloads(query: ModelQueryBuilderContract<typeof User>, keys: UserPreloadKey[]) {
  for (const key of keys) {
    query.preload(key)
  }
}

export default class UserRepository {
  query(options?: ModelAdapterOptions): ModelQueryBuilderContract<typeof User> {
    return User.query(options)
  }

  private baseListQuery(options?: UserListOptions) {
    const { filters, preload } = options ?? {}
    const { name, email } = filters ?? {}
    const keys = resolveUserPreloadKeys(preload)
    const query = this.query()
    applyUserPreloads(query, keys)

    whereLikeAnyColumn(query, 'name', name)
    whereLikeAnyColumn(query, 'email', email)

    return query.orderBy('created_at', 'desc')
  }

  async paginate(options?: UserListOptions) {
    const page = options?.page ?? 1
    const perPage = options?.perPage ?? 10
    return await this.baseListQuery(options).paginate(page, perPage)
  }

  async findById(id: string, options?: UserFindOptions) {
    const keys = resolveUserPreloadKeys(options?.preload)
    const query = this.query().where('id', id)
    applyUserPreloads(query, keys)
    const user = await query.first()
    if (!user) throw new AppException('Usuário não encontrado', 404)
    return user
  }

  /** Several users by id, by id (missing ones are left out). */
  async findMany(ids: string[]) {
    if (ids.length === 0) return new Map<string, User>()
    const users = await this.query().whereIn('id', [...new Set(ids)])
    return new Map(users.map((user) => [user.id, user]))
  }

  async requireById(id: string, trx?: TransactionClientContract) {
    const query = this.query({ client: trx }).where('id', id)
    const user = await query.first()
    if (!user) throw new AppException('Usuário não encontrado', 404)
    return user
  }

  async create(data: Partial<User>, trx?: TransactionClientContract) {
    return await User.create(data, trx ? { client: trx } : undefined)
  }

  async update(id: string, data: Partial<User>, trx?: TransactionClientContract) {
    const user = await this.requireById(id, trx)
    user.merge(data)
    await user.save()
    return user
  }

  /**
   * After "Não foi você?": the second step back to the e-mail code (any
   * authenticator app off, with its recovery codes and a setup left halfway),
   * sign-ins waiting for their code dropped, and push to this account's
   * browsers stopped (the intruder's included).
   */
  async lockOutIntruder(userId: string, trx: TransactionClientContract) {
    await trx.from('login_challenges').where('user_id', userId).whereNull('consumed_at').delete()
    await trx.from('users').where('id', userId).update({
      two_factor_secret: null,
      two_factor_pending_secret: null,
      two_factor_enabled_at: null,
      two_factor_last_step: null,
    })
    await trx.from('user_recovery_codes').where('user_id', userId).delete()
    await trx.from('push_registrations').where('user_id', userId).delete()
  }

  async delete(id: string, trx?: TransactionClientContract) {
    const user = await this.requireById(id, trx)
    await user.delete()
  }
}
