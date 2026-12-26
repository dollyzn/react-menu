import { test } from '@japa/runner'
import { displayName, renameItem } from '#orders/display_name'

test.group('displayName', () => {
  const cheese = (name: string) => ({ name, replaces: 'Queijo' })

  test('the pick takes the place of the word', ({ assert }) => {
    assert.equal(
      displayName('Pastel de Frango com Queijo', [cheese('Catupiry')]),
      'Pastel de Frango com Catupiry'
    )
    assert.equal(
      displayName('Pastel de Queijo', [cheese('Cream Cheese')]),
      'Pastel de Cream Cheese'
    )
  })

  test('whole words only, ignoring case', ({ assert }) => {
    assert.equal(displayName('Pastel de 4 Queijos', [cheese('Cheddar')]), null)
    assert.equal(displayName('pastel com queijo', [cheese('Cheddar')]), 'pastel com Cheddar')
  })

  test('null when nothing changes', ({ assert }) => {
    assert.isNull(displayName('Pastel de Pizza', [cheese('Catupiry')]))
    assert.isNull(displayName('Pastel de Frango com Queijo', [{ name: 'Carne', replaces: null }]))
    assert.isNull(displayName('Pastel de Frango com Queijo', []))
  })

  test('several picks of the same group are listed once each', ({ assert }) => {
    assert.equal(
      displayName('Pastel com Queijo', [cheese('Catupiry'), cheese('Cheddar'), cheese('Catupiry')]),
      'Pastel com Catupiry e Cheddar'
    )
  })

  test('a group that appends puts its pick at the end, in parentheses', ({ assert }) => {
    const cut = (name: string) => ({ name, replaces: null, appends: true })
    assert.equal(
      displayName('Pastel de Carne', [cut('Cortado ao meio')]),
      'Pastel de Carne (Cortado ao meio)'
    )
    assert.equal(
      displayName('Pastel de Frango com Queijo', [cheese('Catupiry'), cut('Cortado ao meio')]),
      'Pastel de Frango com Catupiry (Cortado ao meio)'
    )
    assert.equal(
      displayName('Pastel', [cut('Cortado ao meio'), cut('Bem passado'), cut('Cortado ao meio')]),
      'Pastel (Cortado ao meio e Bem passado)'
    )
  })
})

test.group('renameItem | which picks the name says', () => {
  const cheese = (name: string) => ({ name, replaces: 'Queijo' })
  const cut = { name: 'Cortado ao meio', replaces: null, appends: true }
  const extra = (name: string) => ({ name, replaces: null })

  test('the replaced word and the pick at the end', ({ assert }) => {
    assert.deepEqual(renameItem('Pastel de Queijo', [cheese('Mussarela'), cut, extra('Bacon')]), {
      displayName: 'Pastel de Mussarela (Cortado ao meio)',
      inName: [true, true, false],
    })
  })

  test("a pick whose word isn't in the item's name", ({ assert }) => {
    assert.deepEqual(renameItem('Pastel de Pizza', [cheese('Catupiry'), cut]), {
      displayName: 'Pastel de Pizza (Cortado ao meio)',
      inName: [false, true],
    })
    assert.deepEqual(renameItem('Pastel de 4 Queijos', [cheese('Catupiry')]).inName, [false])
  })

  test('an extra that reads like the name, or like part of a pick', ({ assert }) => {
    assert.deepEqual(
      renameItem('Pastel de Queijo', [cheese('Carne Seca'), extra('Carne')]).inName,
      [true, false]
    )
    assert.deepEqual(renameItem('Pastel de Queijo', [cheese('Cheddar'), extra('Cheddar')]).inName, [
      true,
      false,
    ])
    assert.deepEqual(renameItem('Pastel de Carne', [extra('Carne')]).inName, [false])
  })

  test('picked twice: the name says it once', ({ assert }) => {
    assert.deepEqual(
      renameItem('Pastel de Queijo', [cheese('Cheddar'), cheese('Cheddar'), cheese('Catupiry')])
        .inName,
      [false, false, true]
    )
  })

  test("a pick another group's word replaced in turn", ({ assert }) => {
    assert.deepEqual(
      renameItem('Pastel de Queijo', [cheese('Creme'), { name: 'Chocolate', replaces: 'Creme' }]),
      { displayName: 'Pastel de Chocolate', inName: [false, true] }
    )
  })
})
