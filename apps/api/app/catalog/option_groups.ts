import AppException from '#exceptions/app_exception'

/**
 * A choice group's rule (pure): how many picks, priced how. The service
 * checks the options are the store's add-ons, then this; the assistant's
 * preview runs the same through `OptionGroupService.validate`.
 */

export type GroupRule = {
  minChoices: number
  maxChoices: number
  allowRepeat?: boolean
  pickPrices?: number[] | null
  replacesInName?: string | null
  appendsToName?: boolean
}

const invalid = (message: string) => new AppException(message, 422, 'E_INVALID_GROUP')

/** Refuses a rule the menu couldn't follow with `options` distinct options. */
export function assertGroupRule(rule: GroupRule, options: number) {
  if (rule.minChoices > rule.maxChoices) {
    throw invalid('O mínimo não pode ser maior que o máximo.')
  }
  if (rule.pickPrices && rule.pickPrices.length > rule.maxChoices) {
    throw invalid('Há mais preços por escolha do que escolhas permitidas.')
  }
  // The pick goes in one place of the name: a word's, or the end.
  if (rule.appendsToName && rule.replacesInName?.trim()) {
    throw invalid(
      'Escolha um jeito de mudar o nome do item: trocar uma palavra ou acrescentar no fim.'
    )
  }
  // With repeats one option can fill every pick.
  if (!rule.allowRepeat && rule.maxChoices > options) {
    throw invalid(
      `O grupo tem ${options} ${options === 1 ? 'opção' : 'opções'}: o máximo não pode passar disso.`
    )
  }
}
