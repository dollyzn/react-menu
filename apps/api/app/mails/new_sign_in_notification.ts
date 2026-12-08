import { BaseMail } from '@adonisjs/mail'
import { appBrand, emailHtml, emailText, type EmailContent } from '#mails/layout'
import { geoCredit, placeDetails, type SignInPlace } from '#mails/sign_in_place'

/** Alert 1 (ADR 0028): a session opened on a device the account hasn't used in 90 days. */
export default class NewSignInNotification extends BaseMail {
  subject = 'Novo acesso à sua conta'

  constructor(
    private to: { email: string; name: string | null },
    private place: SignInPlace,
    /** The "Não foi você?" link (/app/secure-account). */
    readonly secureUrl: string
  ) {
    super()
  }

  prepare() {
    const content: EmailContent = {
      preview: `Sua conta foi acessada de ${this.place.device ?? 'um aparelho novo'}. Foi você?`,
      brand: appBrand(),
      eyebrow: 'Segurança',
      title: 'Novo acesso à sua conta',
      blocks: [
        { type: 'paragraph', text: `Olá${this.to.name ? `, ${this.to.name}` : ''}!` },
        {
          type: 'paragraph',
          text: 'Alguém entrou no painel com a sua conta, de um aparelho que ela não usava nos últimos 90 dias. Se foi você, não precisa fazer nada.',
        },
        placeDetails(this.place),
        {
          type: 'callout',
          tone: 'warning',
          title: 'Não foi você?',
          text: 'O botão abaixo tira todos os aparelhos da sua conta, inclusive os de confiança, e manda um link para você trocar a senha.',
        },
        { type: 'button', label: 'Não fui eu: encerrar os acessos', url: this.secureUrl },
      ],
      footer: `O link vale por 7 dias. Avisos de segurança não podem ser desligados.${geoCredit(this.place)}`,
    }
    this.message.to(this.to.email).html(emailHtml(content)).text(emailText(content))
  }
}
