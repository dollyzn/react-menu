import { BaseSeeder } from '@adonisjs/lucid/seeders'
import User from '#models/user'
import env from '#start/env'
import Role from '#models/role'

export default class UserSeeder extends BaseSeeder {
  public async run() {
    // Lowercase, like every address the panel saves (one account per e-mail, any case).
    const email = env.get('ADMIN_USER').trim().toLowerCase()
    const admin = await Role.findByOrFail('name', 'Administrador')

    const existing = await User.findByEmail(email)
    await User.updateOrCreate(
      { email: existing?.email ?? email },
      {
        roleId: admin.id,
        name: 'Admin',
        superUser: true,
        email,
        password: env.get('ADMIN_PASS'),
      }
    )
  }
}
