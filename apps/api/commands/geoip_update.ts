import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import { geoIpPath, updateGeoIpDatabase } from '#security/geoip'

/**
 * Downloads DB-IP's country database now, without waiting for the monthly
 * job (ADR 0028). The worker also fetches it by itself when it is missing:
 *
 *   node ace geoip:update
 */
export default class GeoIpUpdate extends BaseCommand {
  static commandName = 'geoip:update'
  static description = "Download this month's GeoIP country database (DB-IP Lite)"
  static options: CommandOptions = { startApp: true }

  async run() {
    const month = await updateGeoIpDatabase()
    this.logger.success(`Base de países de ${month} salva em ${geoIpPath()}`)
  }
}
