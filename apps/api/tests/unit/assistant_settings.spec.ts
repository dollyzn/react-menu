import { test } from '@japa/runner'
import type { AssistantModelChoice, AssistantProvider } from '@react-menu/contracts'
import { changedSetup } from '#assistant/settings'

const model = (provider: AssistantProvider, name: string) =>
  ({ id: `${provider}:${name}`, provider, model: name, name }) as AssistantModelChoice

const current = {
  keys: { anthropic: 'a', openai: 'o' },
  models: [model('anthropic', 'um'), model('openai', 'dois')],
  defaultModel: 'anthropic:um',
}

test.group('Assistant settings', () => {
  test('removing a key removes its models and moves the default on', ({ assert }) => {
    const next = changedSetup(current, { keys: { anthropic: null } })
    assert.deepEqual(next.keys, { openai: 'o' })
    assert.deepEqual(
      next.models.map((row) => row.id),
      ['openai:dois']
    )
    assert.equal(next.defaultModel, 'openai:dois')
    // The store's own values are left alone.
    assert.property(current.keys, 'anthropic')
  })

  test('a model of a provider without a key is refused', ({ assert }) => {
    assert.throws(
      () => changedSetup(current, { models: [model('google', 'x')] }),
      'Conecte o provedor (cole a chave) antes de escolher os modelos dele.'
    )
  })

  test('the default is one of the models, or the first one', ({ assert }) => {
    assert.equal(changedSetup(current, { defaultModel: 'openai:dois' }).defaultModel, 'openai:dois')
    assert.equal(
      changedSetup(current, { defaultModel: 'openai:sumiu' }).defaultModel,
      'anthropic:um'
    )
    assert.isNull(changedSetup(current, { models: [] }).defaultModel)
  })
})
