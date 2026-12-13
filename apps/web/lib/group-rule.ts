/** Rule of a choice group in words: "Obrigatório · escolha 1", "Opcional · até 2". */
export function groupRule(group: { minChoices: number; maxChoices: number; allowRepeat?: boolean }) {
  const repeat = group.allowRepeat ? " · pode repetir" : "";
  if (group.minChoices === 0) return `Opcional · até ${group.maxChoices}${repeat}`;
  if (group.minChoices === group.maxChoices) return `Obrigatório · escolha ${group.minChoices}${repeat}`;
  return `Obrigatório · de ${group.minChoices} a ${group.maxChoices}${repeat}`;
}

/**
 * How a group's pick renames the item on the staff screens, in words:
 * `Troca "Queijo"`, "Acrescenta ao nome"; null when the name stays.
 */
export function nameRuleLabel(group: { replacesInName?: string | null; appendsToName?: boolean }) {
  if (group.appendsToName) return "Acrescenta a escolha ao nome";
  if (group.replacesInName) return `Troca "${group.replacesInName}" pela escolha`;
  return null;
}
