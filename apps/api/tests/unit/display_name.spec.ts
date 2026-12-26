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
  const end = (group: string, name: string) => ({ name, replaces: null, appends: true, group })
  const cut = end('Cortar ao meio?', 'Cortado ao meio')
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

  test("a pick that reads like another group's word isn't replaced in turn", ({ assert }) => {
    assert.deepEqual(
      renameItem('Pastel de Carne', [
        { name: 'Queijo', replaces: 'Carne' },
        { name: 'Queijo Coalho', replaces: 'Queijo' },
      ]),
      { displayName: 'Pastel de Queijo', inName: [true, false] }
    )
  })

  test('the same pick in two groups of the same word, whatever the capitals', ({ assert }) => {
    assert.deepEqual(
      renameItem('Pastel de Queijo', [cheese('Cheddar'), { name: 'Cheddar', replaces: ' queijo' }]),
      { displayName: 'Pastel de Cheddar', inName: [false, false] }
    )
  })

  test('at the end, a pick that needs its group stays listed', ({ assert }) => {
    const told = (group: string, name: string) =>
      renameItem('Pastel de Carne', [end(group, name)]).inName[0]
    assert.isTrue(told('Cortar ao meio?', 'Cortado ao meio'))
    assert.isFalse(told('Retirar', 'Cebola'))
    assert.isFalse(told('🚫', 'Cebola'))
    assert.isFalse(told('🚫 Cebola', 'Cebola'))
    assert.isFalse(told('- Cebola', 'Cebola'))
    assert.isFalse(told('Sem', 'Queijo sem lactose'))
    assert.isFalse(told('Tirar', 'Tiras de bacon'))
    assert.isFalse(told('Sem cebola?', 'Cebola'))
    assert.isFalse(told('Molho à parte', 'Molho branco'))
  })
})
