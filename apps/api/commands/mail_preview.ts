import { mkdir, writeFile } from 'node:fs/promises'
import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'
import type { BaseMail } from '@adonisjs/mail'
import StoreRole from '#enums/store_role'
import type { EmailBrand } from '#mails/layout'
import type { OrderEmailData } from '#mails/order_email_data'
import ResetPasswordNotification from '#mails/reset_password_notification'
import SignInCodeNotification from '#mails/sign_in_code_notification'
import StaffInviteNotification from '#mails/staff_invite_notification'
import StoreAccessNotification from '#mails/store_access_notification'
import OrderReceiptNotification from '#mails/order_receipt_notification'
import OrderRefundNotification from '#mails/order_refund_notification'
import NotificationMail from '#mails/notification_mail'
import DailySummaryMail from '#mails/daily_summary_mail'
import NewSignInNotification from '#mails/new_sign_in_notification'
import PasswordGuessedNotification from '#mails/password_guessed_notification'
import FailedSignInsNotification from '#mails/failed_sign_ins_notification'
import type { SignInPlace } from '#mails/sign_in_place'

/**
 * Renders every e-mail with sample data into HTML files, to look at them
 * in a browser without sending anything:
 *
 *   node ace mail:preview            # tmp/mail-previews/*.html
 */
export default class MailPreview extends BaseCommand {
  static commandName = 'mail:preview'
  static description = 'Render every e-mail template with sample data into tmp/mail-previews'
  static options: CommandOptions = { startApp: true }

  @flags.string({ description: 'Output directory', default: 'tmp/mail-previews' })
  declare out: string

  async run() {
    const store: EmailBrand = {
      name: 'JJ Pastéis',
      logoUrl:
        'https://images.pexels.com/photos/5949891/pexels-photo-5949891.jpeg?w=120&h=120&fit=crop',
      address: 'Praia do Boqueirão - Santos / SP',
      phone: '(11) 99999-0000',
    }
    const person = { email: 'bruna@example.com', name: 'Bruna' }
    const order: OrderEmailData = {
      number: 42,
      customerName: 'Bruna Lima',
      paymentMethod: 'pix',
      totalLabel: 'R$ 51,00',
      paidAtLabel: '22/10/2026 às 19:42',
      trackingUrl: 'https://menu.example.com/pedido/abc123',
      lines: [
        {
          quantity: 2,
          name: 'Pastel de Carne',
          details: ['+ Catupiry Extra', 'Obs.: bem passado'],
          amount: 'R$ 36,00',
        },
        { quantity: 1, name: 'Pastel de Queijo', details: [], amount: 'R$ 15,00' },
      ],
      totals: [{ label: 'Total', value: 'R$ 51,00', strong: true }],
    }
    const link = 'https://menu.example.com/app/reset-password?token=exemplo'
    const place: SignInPlace = {
      device: 'Chrome em Windows',
      ip: '189.40.12.7',
      country: 'BR',
      at: new Date('2026-12-08T12:14:00Z'),
    }

    const mails: Record<string, BaseMail> = {
      'reset-password': new ResetPasswordNotification(person, link),
      'sign-in-code': new SignInCodeNotification(person, '482913', {
        minutes: 10,
        device: 'Chrome 141 em Windows 10',
        ip: '189.40.12.7',
      }),
      'staff-invite': new StaffInviteNotification(
        person,
        { store, role: StoreRole.ATTENDANT, invitedBy: 'Carlos' },
        `${link}&invite=1`
      ),
      'store-access': new StoreAccessNotification(
        person,
        { store, role: StoreRole.KITCHEN, addedBy: 'Carlos' },
        'https://menu.example.com/app/stores/1'
      ),
      'order-receipt': new OrderReceiptNotification(
        person.email,
        { ...store, pickup: { minutes: 15 } },
        order
      ),
      'order-refund': new OrderRefundNotification(person.email, store, order),
      'order-receipt-no-logo': new OrderReceiptNotification(
        person.email,
        { name: 'Pastelaria Nova', pickup: 'ready' },
        { ...order, paymentMethod: 'card' }
      ),
      'notification': new NotificationMail(person, {
        label: 'Estorno não concluído',
        title: 'Estorno do pedido #42 não concluído',
        body: 'O estorno de R$ 51,00 do pedido #42 falhou no Mercado Pago. Confira e tente de novo pelo painel.',
        url: '/app/stores/1/orders',
        brand: store,
      }),
      'security-new-sign-in': new NewSignInNotification(
        person,
        place,
        'https://menu.example.com/app/secure-account?token=exemplo'
      ),
      'security-new-sign-in-no-country': new NewSignInNotification(
        person,
        { ...place, country: null },
        'https://menu.example.com/app/secure-account?token=exemplo'
      ),
      'security-password-guessed': new PasswordGuessedNotification(
        person,
        { ...place, device: 'Firefox em Linux', ip: '45.155.205.12', country: 'NL' },
        'https://menu.example.com/app/settings'
      ),
      'security-failed-sign-ins': new FailedSignInsNotification(
        person,
        20,
        { ...place, device: null, ip: '103.21.244.9', country: 'VN' },
        'https://menu.example.com/app/settings'
      ),
      'daily-summary': new DailySummaryMail(person, {
        dateLabel: 'ontem (06/11)',
        stores: [
          {
            storeId: '1',
            storeName: 'JJ Pastéis',
            revenue: 1843.5,
            orders: 87,
            averageTicket: 21.19,
            cancelled: 2,
            previousRevenue: 1620,
            topItems: [
              { name: 'Pastel de Carne', quantity: 34 },
              { name: 'Pastel de Queijo', quantity: 28 },
              { name: 'Caldo de Cana 500 ml', quantity: 25 },
            ],
            lowStock: [{ name: 'Mussarela' }, { name: 'Massa de pastel' }],
          },
          {
            storeId: '2',
            storeName: 'JJ Pastéis - Feira',
            revenue: 640,
            orders: 31,
            averageTicket: 20.65,
            cancelled: 0,
            previousRevenue: null,
            topItems: [{ name: 'Pastel de Frango', quantity: 12 }],
            lowStock: [],
          },
        ],
      }),
    }

    await mkdir(this.out, { recursive: true })
    for (const [name, mail] of Object.entries(mails)) {
      await mail.build()
      const { message } = mail.message.toJSON()
      await writeFile(`${this.out}/${name}.html`, String(message.html))
      await writeFile(`${this.out}/${name}.txt`, String(message.text))
    }
    this.logger.success(`${Object.keys(mails).length} e-mails in ${this.out}`)
  }
}
