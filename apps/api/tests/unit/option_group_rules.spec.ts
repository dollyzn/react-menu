import { test } from '@japa/runner'
import AppException from '#exceptions/app_exception'
import { assertGroupRule, type GroupRule } from '#catalog/option_groups'
import { refusalOf } from '#tests/helpers/errors'

/** The refusal's message (every group refusal shares `E_INVALID_GROUP`). */
function messageOf(rule: GroupRule, options: number) {
  try {
    assertGroupRule(rule, options)
  } catch (error) {
    if (error instanceof AppException) return error.message
    throw error
  }
}

test.group('Choice group rules', () => {
  test('a rule within its options passes', ({ assert }) => {
    assert.isUndefined(refusalOf(() => assertGroupRule({ minChoices: 1, maxChoices: 2 }, 3)))
    assert.isUndefined(refusalOf(() => assertGroupRule({ minChoices: 0, maxChoices: 3 }, 3)))
  })

  test('the minimum never passes the maximum', ({ assert }) => {
    assert.equal(
      refusalOf(() => assertGroupRule({ minChoices: 3, maxChoices: 2 }, 5)),
      'E_INVALID_GROUP'
    )
    assert.match(messageOf({ minChoices: 3, maxChoices: 2 }, 5)!, /mínimo/)
  })

  test('prices by pick order stop at the maximum', ({ assert }) => {
    const rule = { minChoices: 0, maxChoices: 2, pickPrices: [3, 5] }
    assert.isUndefined(refusalOf(() => assertGroupRule(rule, 4)))
    assert.match(messageOf({ ...rule, pickPrices: [3, 5, 5] }, 4)!, /preços por escolha/)
  })

  test('without repeats the maximum stops at the options', ({ assert }) => {
    assert.equal(
      messageOf({ minChoices: 1, maxChoices: 3 }, 2),
      'O grupo tem 2 opções: o máximo não pode passar disso.'
    )
    assert.equal(
      messageOf({ minChoices: 1, maxChoices: 2 }, 1),
      'O grupo tem 1 opção: o máximo não pode passar disso.'
    )
    assert.isUndefined(
      refusalOf(() => assertGroupRule({ minChoices: 1, maxChoices: 3, allowRepeat: true }, 1))
    )
  })

  test('the pick goes in one place of the name: a word or the end', ({ assert }) => {
    const rule = { minChoices: 0, maxChoices: 1 }
    assert.isUndefined(refusalOf(() => assertGroupRule({ ...rule, appendsToName: true }, 1)))
    assert.isUndefined(
      refusalOf(() => assertGroupRule({ ...rule, appendsToName: true, replacesInName: ' ' }, 1))
    )
    assert.match(
      messageOf({ ...rule, appendsToName: true, replacesInName: 'Queijo' }, 1)!,
      /trocar uma palavra ou acrescentar no fim/
    )
  })
})
