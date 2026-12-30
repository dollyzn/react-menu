import type { AssistantApprovalPreview } from "@react-menu/contracts";
import { STOCK_TYPE, stockKinds, stockRows } from "./stock-entries";
import { paidWith } from "@/components/app/payments/counter-methods";
import { formatCurrencyBRL } from "@/utils/string";
import { formatDay } from "@/lib/report-period";
import { DAY_NAMES, intervalsText } from "@/lib/opening-hours";

/** What the approval card asks, by kind of change. */
export function approvalTitle(preview: AssistantApprovalPreview) {
  switch (preview.kind) {
    case "update_items":
      return preview.rows.length === 1 ? `Alterar ${preview.rows[0].name}` : `Alterar ${preview.rows.length} itens`;
    case "record_stock": {
      const rows = stockRows(preview);
      return rows.length === 1 ? `${STOCK_TYPE[rows[0].type]} de ${rows[0].name}` : `${stockKinds(rows)} de ${rows.length} insumos`;
    }
    case "create_menu_items": {
      const items = preview.categories.reduce((sum, category) => sum + category.items.length, 0);
      return `Criar ${items} ${items === 1 ? "item" : "itens"} no cardápio`;
    }
    case "update_addons":
      return preview.rows.length === 1 ? `Alterar o adicional ${preview.rows[0].name}` : `Alterar ${preview.rows.length} adicionais`;
    case "recipes":
      return preview.rows.length === 1 ? `Ajustar a receita de ${preview.rows[0].name}` : `Ajustar ${preview.rows.length} receitas`;
    case "create_addons":
      return preview.addons.length === 1
        ? `Cadastrar o adicional "${preview.addons[0].name}"`
        : `Cadastrar ${preview.addons.length} adicionais`;
    case "store_status":
      return preview.status === "open" ? "Abrir a loja" : preview.status === "closed" ? "Fechar a loja" : "Colocar a loja em manutenção";
    case "pickup_time":
      return `Tempo de retirada: ${preview.after} min`;
    case "opening_hours":
      if (preview.days.length === 0) return preview.scheduleEnabled ? "Seguir o horário de funcionamento" : "Abrir e fechar a loja à mão";
      return preview.days.length === 1
        ? `Horário de ${DAY_NAMES[preview.days[0].day].toLowerCase()}: ${intervalsText(preview.days[0].after)}`
        : `Mudar o horário de ${preview.days.length} dias`;
    case "cancel_order":
      return `Cancelar o pedido #${preview.number} (${preview.customerName})`;
    case "order_ready":
      return `Marcar o pedido #${preview.number} (${preview.customerName}) como pronto`;
    case "receive_payment":
      return `Receber ${formatCurrencyBRL(preview.amount)} ${paidWith(preview.method)}${preview.deliver ? " e entregar" : ""}: pedido #${preview.number} (${preview.customerName})`;
    case "deliver_order":
      return `Entregar o pedido #${preview.number} (${preview.customerName})`;
    case "adjust_order": {
      const { before, after } = preview;
      const parts = [
        after.discount !== before.discount && (after.discount > 0 ? `Desconto de ${formatCurrencyBRL(after.discount)}` : "Tirar o desconto"),
        after.surcharge !== before.surcharge &&
          (after.surcharge > 0 ? `Acréscimo de ${formatCurrencyBRL(after.surcharge)}` : "Tirar o acréscimo"),
      ].filter((part) => part !== false);
      // Only a reason changed: the amounts stay.
      const what = parts.length > 0 ? parts.join(" e ").replace(/ e ([AT])/, (_, first: string) => ` e ${first.toLowerCase()}`) : "Mudar o motivo";
      return `${what} no pedido #${preview.number} (${preview.customerName})`;
    }
    case "pay_later":
      return `Deixar o pedido #${preview.number} (${preview.customerName}) para pagar depois${preview.deliver ? " e entregar" : ""}`;
    case "receive_pay_later":
      return `Receber ${formatCurrencyBRL(preview.amount)} ${paidWith(preview.method)} de ${preview.customerName}: ${
        preview.orders.length === 1 ? `pedido #${preview.orders[0].number}` : `${preview.orders.length} pedidos`
      }`;
    case "settle_partner":
      return `Marcar ${formatCurrencyBRL(preview.total)} de comissão de ${preview.partnerName} como pago`;
    case "cancel_request":
      return preview.approve
        ? `Cancelar o pedido #${preview.number} (${preview.customerName})`
        : `Recusar o cancelamento do pedido #${preview.number}`;
    case "item_details":
      return `Alterar ${preview.before.name}`;
    case "option_group":
      return `Alterar o grupo "${preview.before.name}"`;
    case "new_option_group":
      return `Criar o grupo "${preview.group.name}"`;
    case "item_extras":
      return preview.rows.length === 1
        ? `Mudar os grupos e adicionais de ${preview.rows[0].name}`
        : `Mudar os grupos e adicionais de ${preview.rows.length} itens`;
    case "new_promotion":
      return `Criar a promoção "${preview.name}" (${preview.label})`;
    case "new_coupon":
      return `Criar o cupom ${preview.code}`;
    case "pause_discount":
      return `${preview.paused ? "Pausar" : "Retomar"} ${preview.target === "coupon" ? "o cupom" : "a promoção"} ${preview.target === "coupon" ? preview.name : `"${preview.name}"`}`;
    case "whatsapp_settings":
      return preview.rows.length === 1
        ? `${preview.rows[0].after ? "Ligar" : "Desligar"} no WhatsApp: ${preview.rows[0].label}`
        : `Mudar ${preview.rows.length} configurações do WhatsApp`;
  }
}

/** What approving does, in a sentence. */
export function approvalDescription(preview: AssistantApprovalPreview) {
  switch (preview.kind) {
    case "update_items":
      return `${preview.summary}. O cardápio online e o PDV mudam na hora.`;
    case "record_stock": {
      const rows = stockRows(preview);
      if (rows.length === 1) return rows[0].note ?? "Entra no histórico do insumo.";
      return "Tudo ou nada: entram juntos no histórico de cada insumo.";
    }
    case "create_menu_items":
      return "Os itens entram pausados e sem foto: revise e ative em Itens.";
    case "update_addons":
      return `${preview.summary}. Vale em todos os grupos e itens que usam ${preview.rows.length === 1 ? "o adicional" : "esses adicionais"}; o preço definido num grupo continua o do grupo.`;
    case "recipes":
      return "Por unidade vendida, na unidade de cada insumo. Vale para os próximos pedidos e para o que o cardápio mostra como disponível.";
    case "create_addons":
      return preview.addons.some((addon) => addon.existed)
        ? "Os que já existem com o mesmo nome e preço são reaproveitados. Entram sem receita: não baixam estoque até você cadastrar uma."
        : "Ficam prontos para usar em grupos de escolha e itens. Entram sem receita: não baixam estoque até você cadastrar uma.";
    case "store_status":
      if (preview.status === "open") return "Volta a receber pedidos online" + (preview.scheduleEnabled ? ", seguindo o horário de funcionamento." : ".");
      return preview.scheduleEnabled
        ? "Para os pedidos online até o fim do horário de hoje; depois volta a seguir o horário. O PDV continua."
        : "Para os pedidos online até alguém abrir de novo. O PDV continua.";
    case "pickup_time":
      return "É o tempo que o cardápio mostra aos clientes e que marca um pedido como atrasado.";
    case "opening_hours":
      if (preview.maintenance) return "A loja está em manutenção: fica fechada até alguém abrir, seja qual for o horário.";
      return preview.scheduleEnabled
        ? "O cardápio online abre e fecha sozinho por este horário. O PDV continua funcionando a qualquer hora."
        : "O horário fica salvo, mas a loja segue aberta ou fechada à mão até você ligar \"Seguir o horário\".";
    case "settle_partner":
      return `${preview.orders === 1 ? "1 venda já entregue" : `${preview.orders} vendas já entregues`} até ${formatDay(preview.until)}. O pagamento em si é feito por fora; o parceiro vê o acerto na tela dele.`;
    case "cancel_request":
      return preview.approve
        ? preview.amountPaid > 0
          ? `${preview.partnerName ?? "O parceiro"} pediu: “${preview.reason}”. O que foi pago na maquininha volta sozinho.`
          : `${preview.partnerName ?? "O parceiro"} pediu: “${preview.reason}”.`
        : `${preview.partnerName ?? "O parceiro"} pediu: “${preview.reason}”. O pedido segue e o parceiro é avisado.`;
    case "cancel_order":
      return preview.amountPaid > 0
        ? `Já foram pagos ${formatCurrencyBRL(preview.amountPaid)}: o que entrou online ou na maquininha volta sozinho; dinheiro do balcão se devolve à mão.`
        : "O estoque dos itens volta. Não dá para desfazer.";
    case "order_ready":
      return preview.cancelRequested
        ? "Atenção: pediram o cancelamento deste pedido e um gerente ainda não respondeu."
        : "Tudo o que falta sai da fila da cozinha e o pedido vai para Prontos.";
    case "receive_payment":
      return [
        preview.alreadyPaid > 0 && `Já foram recebidos ${formatCurrencyBRL(preview.alreadyPaid)}; este é o restante.`,
        preview.toKitchen && "O pedido vai para a cozinha.",
        "Só registra o que o cliente já pagou no balcão, em seu nome: não cobra na maquininha.",
      ]
        .filter(Boolean)
        .join(" ");
    case "adjust_order":
      return preview.after.total <= 0
        ? "O pedido sai de graça e já conta como pago."
        : "Vale para o pedido inteiro, antes de receber o pagamento.";
    case "pay_later":
      return [
        `${formatCurrencyBRL(preview.owed)} ficam em aberto${preview.customerPhone ? ` (telefone ${preview.customerPhone})` : ""}, para os gerentes acompanharem.`,
        preview.deliver && "Depois de entregue não dá para desfazer.",
      ]
        .filter(Boolean)
        .join(" ");
    case "receive_pay_later":
      return `Só registra o que o cliente${preview.customerPhone ? ` (telefone ${preview.customerPhone})` : ""} já pagou no balcão, em seu nome: não cobra na maquininha.`;
    case "deliver_order":
      if (preview.owed > 0) return `Vai sem pagar: ${formatCurrencyBRL(preview.owed)} continuam em Pagar depois. Não dá para desfazer.`;
      return preview.partnerName
        ? `Já está pago. Entregue a ${preview.partnerName}, que leva ao cliente. Não dá para desfazer.`
        : "Já está pago. Não dá para desfazer.";
    case "item_details":
      return "Muda no cardápio online e no PDV.";
    case "option_group": {
      const { count, names } = preview.items;
      if (count === 0) return "Nenhum item usa este grupo agora.";
      const list = names.slice(0, 3).join(", ") + (count > 3 ? ` e mais ${count - 3}` : "");
      return count === 1 ? `Muda no único item que o usa: ${list}.` : `Muda nos ${count} itens que o usam: ${list}.`;
    }
    case "new_option_group": {
      const base = preview.copyOf ? `Uma cópia de "${preview.copyOf}" com a regra abaixo.` : "Um grupo de escolha novo.";
      if (preview.items.length === 0) return `${base} Ainda sem itens.`;
      const where = `${preview.items.length} ${preview.items.length === 1 ? "item" : "itens"}`;
      return preview.replaces
        ? `${base} Entra no lugar de "${preview.replaces}" em ${where}; os outros itens continuam como estão.`
        : `${base} Entra em ${where}.`;
    }
    case "item_extras":
      return "Muda no cardápio online e no PDV.";
    case "new_promotion":
      return `${preview.when}. O cardápio online e o PDV aplicam sozinhos nesses horários; não vale para parceiros.`;
    case "new_coupon":
      return "Vale no checkout e no PDV a partir de agora. Dá para pausar em Promoções e cupons.";
    case "pause_discount":
      if (preview.target === "coupon") {
        return preview.paused ? "Deixa de ser aceito até ser retomado; os pedidos que já usaram continuam." : "Volta a ser aceito no checkout e no PDV.";
      }
      return preview.paused ? "Os preços voltam ao normal no cardápio e no PDV até ser retomada." : "Volta a baixar os preços nos dias e horários dela.";
    case "whatsapp_settings": {
      const login = preview.rows.find((row) => row.key === "customerLogin");
      const notices = preview.rows.some((row) => row.key !== "customerLogin");
      return [
        notices && "Os avisos valem para os próximos pedidos dos clientes que pediram.",
        login &&
          (login.after
            ? "Os clientes voltam a abrir o histórico provando o celular pelo WhatsApp."
            : "Os clientes deixam de abrir o histórico pelo WhatsApp."),
        "Dá para mudar de novo em Loja › WhatsApp.",
      ]
        .filter(Boolean)
        .join(" ");
    }
  }
}
