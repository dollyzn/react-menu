import { BaseMail } from '@adonisjs/mail'
import { appBrand, emailHtml, emailText, type EmailContent } from '#mails/layout'
import { geoCredit, placeDetails, type SignInPlace } from '#mails/sign_in_place'

/**
 * Alert 3 (ADR 0028): many wrong passwords on the account within an hour,
 * from any number of IPs. The account keeps working: this only tells.
 */
export default class FailedSignInsNotification extends BaseMail {
  subject = 'Muitas tentativas de entrar na sua conta'

  constructor(
    private to: { email: string; name: string | null },
    private attempts: number,
    /** The attempt that crossed the limit. */
    private place: SignInPlace,
    private settingsUrl: string
  ) {
    super()
  }

  prepare() {
    const content: EmailContent = {
      preview: `Erraram a senha da sua conta ${this.attempts} vezes na última hora. Ninguém entrou.`,
      brand: appBrand(),
      eyebrow: 'Segurança',
      title: 'Muitas senhas erradas na sua conta',
      blocks: [
        { type: 'paragraph', text: `Olá${this.to.name ? `, ${this.to.name}` : ''}!` },
        {
          type: 'paragraph',
          text: `Na última hora, alguém errou a senha da sua conta ${this.attempts} vezes. Ninguém entrou. A última tentativa:`,
        },
        placeDetails(this.place),
        {
          type: 'callout',
          tone: 'info',
          title: 'Sua conta continua protegida',
          text: 'Mesmo com a senha certa, ninguém entra sem o código de acesso. Se a sua senha é curta ou é a mesma de outros sites, troque-a.',
        },
        { type: 'button', label: 'Trocar a senha', url: this.settingsUrl },
      ],
      footer: `Mandamos este aviso no máximo uma vez por dia.${geoCredit(this.place)}`,
    }
    this.message.to(this.to.email).html(emailHtml(content)).text(emailText(content))
  }
}
