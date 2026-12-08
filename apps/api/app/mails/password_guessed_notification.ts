import { BaseMail } from '@adonisjs/mail'
import { appBrand, emailHtml, emailText, type EmailContent } from '#mails/layout'
import { geoCredit, placeDetails, type SignInPlace } from '#mails/sign_in_place'

/**
 * Alert 2 (ADR 0028): the password was right, but the second step was locked
 * by wrong codes. Someone else probably has the password.
 */
export default class PasswordGuessedNotification extends BaseMail {
  subject = 'Alguém acertou a senha da sua conta'

  constructor(
    private to: { email: string; name: string | null },
    private place: SignInPlace,
    private settingsUrl: string
  ) {
    super()
  }

  prepare() {
    const content: EmailContent = {
      preview: 'A senha estava certa, mas o código de acesso não. Troque a senha agora.',
      brand: appBrand(),
      eyebrow: 'Segurança',
      title: 'Alguém acertou a sua senha',
      blocks: [
        { type: 'paragraph', text: `Olá${this.to.name ? `, ${this.to.name}` : ''}!` },
        {
          type: 'paragraph',
          text: 'Alguém digitou a sua senha certa no painel, mas errou o código de acesso várias vezes e não conseguiu entrar.',
        },
        placeDetails(this.place),
        {
          type: 'callout',
          tone: 'warning',
          title: 'Troque a senha agora',
          text: 'Se não foi você errando o código, a sua senha está com outra pessoa. Troque-a e não use a mesma em outros sites. Um app autenticador deixa a conta ainda mais protegida.',
        },
        { type: 'button', label: 'Trocar a senha', url: this.settingsUrl },
      ],
      footer: `Avisos de segurança não podem ser desligados.${geoCredit(this.place)}`,
    }
    this.message.to(this.to.email).html(emailHtml(content)).text(emailText(content))
  }
}
