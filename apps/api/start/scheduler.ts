/*
|--------------------------------------------------------------------------
| Scheduler
|--------------------------------------------------------------------------
|
| This file is used to define scheduled jobs. You can schedule jobs to run
| at specific intervals using cron expressions or duration strings.
|
| Example:
|
|   import SendWeeklyReport from '#jobs/send_weekly_report'
|
|   SendWeeklyReport.schedule({ userId: 1 })
|     .cron('0 9 * * MON')
|     .run()
|
*/

import logger from '@adonisjs/core/services/logger'
import SendDailySummaries from '#jobs/send_daily_summaries'
import PruneAssistantFeedback from '#jobs/prune_assistant_feedback'
import PruneWhatsAppMedia from '#jobs/prune_whatsapp_media'
import PruneNotifications from '#jobs/prune_notifications'
import AnnouncePromotionWindows from '#jobs/announce_promotion_windows'
import { BUSINESS_TIMEZONE } from '#helpers/business_time'
import UpdateGeoIpDatabase from '#jobs/update_geoip_database'
import { geoIpInstalled } from '#security/geoip'

// The daily summary e-mail: every hour on the hour, for the people who chose
// that hour. The id keeps one schedule however many times the API starts.
await SendDailySummaries.schedule({})
  .id('daily-summaries')
  .cron('0 * * * *')
  .timezone(BUSINESS_TIMEZONE)
  .run()
  .catch((error) => logger.error({ err: error }, 'could not schedule the daily summaries'))

// Pipo's ratings keep the answer for 180 days: dropped every night at 3am.
await PruneAssistantFeedback.schedule({})
  .id('prune-assistant-feedback')
  .cron('0 3 * * *')
  .timezone(BUSINESS_TIMEZONE)
  .run()
  .catch((error) => logger.error({ err: error }, 'could not schedule the feedback pruning'))

// Customers' WhatsApp audios and photos (ADR 0030) are kept 30 days.
await PruneWhatsAppMedia.schedule({})
  .id('prune-whatsapp-media')
  .cron('30 3 * * *')
  .timezone(BUSINESS_TIMEZONE)
  .run()
  .catch((error) => logger.error({ err: error }, 'could not schedule the WhatsApp media pruning'))

// The bell keeps notifications 90 days, read or not.
await PruneNotifications.schedule({})
  .id('prune-notifications')
  .cron('45 3 * * *')
  .timezone(BUSINESS_TIMEZONE)
  .run()
  .catch((error) => logger.error({ err: error }, 'could not schedule the notifications pruning'))

// Promotions start and stop by the clock (ADR 0029): screens hear it within a minute.
await AnnouncePromotionWindows.schedule({})
  .id('announce-promotion-windows')
  .cron('* * * * *')
  .timezone(BUSINESS_TIMEZONE)
  .run()
  .catch((error) => logger.error({ err: error }, 'could not schedule the promotion windows'))

// The GeoIP country database (security e-mails, ADR 0028): DB-IP publishes a
// new one at the start of each month. Also fetched once now while there is none.
await UpdateGeoIpDatabase.schedule({})
  .id('update-geoip-database')
  .cron('0 5 3 * *')
  .timezone(BUSINESS_TIMEZONE)
  .run()
  .catch((error) => logger.error({ err: error }, 'could not schedule the GeoIP update'))
try {
  if (!(await geoIpInstalled())) {
    await UpdateGeoIpDatabase.dispatch({}).dedup({ id: 'geoip-missing', ttl: '1h' })
  }
} catch (error) {
  logger.error({ err: error }, 'could not queue the GeoIP download')
}
