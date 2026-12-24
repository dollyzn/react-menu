import type { NotificationCategory } from '@react-menu/contracts'
import StoreStatus from '#enums/store_status'
import StoreRole from '#enums/store_role'
import PartnerCommissionType from '#enums/partner_commission_type'
import { brl } from '#helpers/money'

/**
 * Every notification the system can send is declared here. To add a new
 * one, add an entry: its `data` type is enforced at every
 * `NotificationService.notify()` call site, and `render` produces the text
 * shown in the app, in the realtime toast and in web push.
 *
 * `category` drives the tabs and icons in the web notifications popover
 * (`NotificationCategory` in @react-menu/contracts).
 */

export type { NotificationCategory } from '@react-menu/contracts'

export type RenderedNotification = {
  title: string
  body: string
  /** In-app path opened when the notification is clicked. */
  url?: string
}

type Template<Data> = {
  category: NotificationCategory
  /** In the preferences ("Novos pedidos") and as the e-mail's label. */
  label: string
  description: string
  /** Channels before the person chooses (the bell always records it). */
  defaults: { push: boolean; email: boolean }
  /** Who gets it, so who sees it in the preferences: store staff or platform admins. */
  audience: 'staff' | 'super'
  render: (data: Data) => RenderedNotification
}

function defineTemplate<Data extends Record<string, unknown>>(template: Template<Data>) {
  return template
}

export const storeRoleLabels: Record<StoreRole, string> = {
  [StoreRole.MANAGER]: 'gerente',
  [StoreRole.ATTENDANT]: 'atendente',
  [StoreRole.KITCHEN]: 'cozinha',
  [StoreRole.PARTNER]: 'parceiro',
}

const storeStatusLabels: Record<StoreStatus, string> = {
  [StoreStatus.OPEN]: 'aberta',
  [StoreStatus.CLOSED]: 'fechada',
  [StoreStatus.MAINTENANCE]: 'em manutenção',
}

function formatCommission(type: PartnerCommissionType, value: number) {
  return type === PartnerCommissionType.PERCENT
    ? `${value.toLocaleString('pt-BR')}% de cada venda`
    : `${brl(value)} por unidade vendida`
}

export const notificationTemplates = {
  'store.status_changed': defineTemplate<{
    storeId: string
    storeName: string
    status: StoreStatus
    changedBy: string
  }>({
    category: 'store',
    label: 'Loja aberta ou fechada',
    description: 'Quando alguém da equipe abre, fecha ou põe a loja em manutenção.',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, storeName, status, changedBy }) => ({
      title: `${storeName} está ${storeStatusLabels[status]}`,
      body: `${changedBy} alterou o status da loja para ${storeStatusLabels[status]}.`,
      url: `/app/stores/${storeId}`,
    }),
  }),

  'store.member_added': defineTemplate<{
    storeId: string
    storeName: string
    role: StoreRole
    addedBy: string
  }>({
    category: 'store',
    label: 'Adicionado a uma equipe',
    description: 'Quando você passa a fazer parte da equipe de uma loja.',
    defaults: { push: true, email: true },
    audience: 'staff',
    render: ({ storeId, storeName, role, addedBy }) => ({
      title: `Você agora faz parte da ${storeName}`,
      body: `${addedBy} adicionou você à equipe como ${storeRoleLabels[role]}.`,
      url: `/app/stores/${storeId}${role === StoreRole.PARTNER ? '/partner' : ''}`,
    }),
  }),

  'order.received': defineTemplate<{
    storeId: string
    orderNumber: number
    customerName: string
    itemsCount: number
  }>({
    category: 'order',
    label: 'Novos pedidos',
    description: 'Cada pedido feito pelo cardápio online (os do PDV, não).',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, orderNumber, customerName, itemsCount }) => ({
      title: `Novo pedido #${orderNumber}`,
      body: `${customerName} · ${itemsCount} ${itemsCount === 1 ? 'item' : 'itens'}`,
      url: `/app/stores/${storeId}/orders`,
    }),
  }),

  'order.refund_failed': defineTemplate<
    | { storeId: string; orderId: string; orderNumber: number }
    /** A machine charge for several orders (ADR 0031): only Mercado Pago can refund it. */
    | {
        storeId: string
        charge: { id: string | null; amount: number; orderNumbers: number[] }
      }
  >({
    category: 'order',
    label: 'Estorno não concluído',
    description: 'Quando o estorno automático de um pedido falha e precisa de você.',
    defaults: { push: true, email: true },
    audience: 'staff',
    render: (data) =>
      'charge' in data
        ? {
            title: `Reembolso de ${brl(data.charge.amount)} não concluído`,
            body: `A cobrança dos pedidos ${data.charge.orderNumbers.map((number) => `#${number}`).join(', ')} na maquininha precisa voltar inteira para o cliente, e o reembolso automático falhou. Faça pelo Mercado Pago${data.charge.id ? ` (cobrança ${data.charge.id})` : ''}.`,
            url: `/app/stores/${data.storeId}/orders?view=pagar-depois`,
          }
        : {
            title: `Reembolso do pedido #${data.orderNumber} não concluído`,
            body: 'O reembolso automático falhou várias vezes. Tente "Reembolsar agora" no pedido ou faça pelo Mercado Pago.',
            url: `/app/stores/${data.storeId}/orders?view=historico&pedido=${data.orderId}`,
          },
  }),

  'partner.order_ready': defineTemplate<{
    storeId: string
    orderNumber: number
    customerName: string
  }>({
    category: 'order',
    label: 'Pedido de parceiro pronto',
    description: 'Parceiros: quando a loja termina um pedido seu e vai entregá-lo a você.',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, orderNumber, customerName }) => ({
      title: `Pedido #${orderNumber} pronto`,
      body: `O pedido de ${customerName} ficou pronto na loja.`,
      url: `/app/stores/${storeId}/partner/orders`,
    }),
  }),

  'partner.order_handed_over': defineTemplate<{
    storeId: string
    orderNumber: number
    customerName: string
  }>({
    category: 'order',
    label: 'Pedido entregue ao parceiro',
    description: 'Parceiros: quando a loja marca um pedido seu como entregue a você.',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, orderNumber, customerName }) => ({
      title: `Pedido #${orderNumber} com você`,
      body: `A loja entregou o pedido de ${customerName}. Marque quando entregar ao cliente.`,
      url: `/app/stores/${storeId}/partner/orders`,
    }),
  }),

  'partner.commission_changed': defineTemplate<{
    storeId: string
    partnerName: string
    commissionType: PartnerCommissionType
    commissionValue: number
  }>({
    category: 'store',
    label: 'Comissão alterada',
    description: 'Parceiros: quando a loja muda a sua comissão (vale para os pedidos novos).',
    defaults: { push: true, email: true },
    audience: 'staff',
    render: ({ storeId, commissionType, commissionValue }) => ({
      title: 'Sua comissão mudou',
      body: `A partir de agora: ${formatCommission(commissionType, commissionValue)}. Os pedidos já feitos mantêm a comissão de antes.`,
      url: `/app/stores/${storeId}/partner/commission`,
    }),
  }),

  'whatsapp.handoff': defineTemplate<{
    storeId: string
    conversationId: string
    customerName: string
    reason: string
  }>({
    category: 'order',
    label: 'Cliente quer falar com a equipe',
    description:
      'Quando o atendimento do WhatsApp passa uma conversa para uma pessoa (o cliente pediu, ou o assunto pede alguém).',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, conversationId, customerName, reason }) => ({
      title: `${customerName} quer falar com a equipe`,
      body: `No WhatsApp: ${reason}`,
      url: `/app/stores/${storeId}/conversations?conversa=${conversationId}`,
    }),
  }),

  'order.cancel_requested': defineTemplate<{
    storeId: string
    orderId: string
    orderNumber: number
    requestedBy: string
    partnerName: string | null
    reason: string
  }>({
    category: 'order',
    label: 'Cancelamento solicitado',
    description: 'Gerentes: quando um parceiro pede para cancelar um pedido.',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, orderId, orderNumber, requestedBy, partnerName, reason }) => ({
      title: `Cancelar o pedido #${orderNumber}?`,
      body: `${partnerName ?? requestedBy} pediu o cancelamento: ${reason}`,
      url: `/app/stores/${storeId}/orders?pedido=${orderId}`,
    }),
  }),

  'order.cancel_decided': defineTemplate<{
    storeId: string
    orderNumber: number
    approved: boolean
    decidedBy: string
    note: string | null
  }>({
    category: 'order',
    label: 'Resposta ao cancelamento',
    description: 'Quando um gerente aprova ou recusa o cancelamento que você pediu.',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ storeId, orderNumber, approved, decidedBy, note }) => ({
      title: approved
        ? `Pedido #${orderNumber} cancelado`
        : `Cancelamento do pedido #${orderNumber} recusado`,
      body: `${decidedBy} ${approved ? 'aprovou' : 'recusou'} o cancelamento.${note ? ` ${note}` : ''}`,
      url: `/app/stores/${storeId}/partner/orders`,
    }),
  }),

  'system.job_failed': defineTemplate<{ job: string; detail: string }>({
    category: 'system',
    label: 'Falhas em tarefas do sistema',
    description: 'Tarefas em segundo plano que desistiram depois de todas as tentativas.',
    defaults: { push: true, email: true },
    audience: 'super',
    render: ({ job, detail }) => ({
      title: 'Tarefa em segundo plano falhou',
      body: `${job} desistiu depois de todas as tentativas: ${detail}`,
    }),
  }),

  'system.announcement': defineTemplate<{ title: string; body: string; url?: string }>({
    category: 'system',
    label: 'Avisos da plataforma',
    description: 'Novidades e avisos importantes sobre o sistema.',
    defaults: { push: true, email: false },
    audience: 'staff',
    render: ({ title, body, url }) => ({ title, body, url }),
  }),
}

export type NotificationType = keyof typeof notificationTemplates

export type NotificationData<Type extends NotificationType> = Parameters<
  (typeof notificationTemplates)[Type]['render']
>[0]

export function renderNotification<Type extends NotificationType>(
  type: Type,
  data: NotificationData<Type>
) {
  const template = notificationTemplates[type] as Template<NotificationData<Type>>
  return { category: template.category, ...template.render(data) }
}
