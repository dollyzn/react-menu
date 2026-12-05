import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * 👍/👎 on Pipo's answers. One rating per answer; a 👎 can say why. The
 * snapshot (the question and the answer as they were) is kept for 180 days
 * (a scheduled job clears it), and is cleared at once when the
 * conversation is deleted (a trigger, whatever deletes it): the rating and
 * its numbers stay. Store managers
 * see only the totals; super users review the answers.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('assistant_feedback', (table) => {
      table.uuid('id').primary().defaultTo(this.raw('uuid_generate_v4()'))
      table.uuid('store_id').notNullable().references('id').inTable('stores').onDelete('CASCADE')
      table.uuid('user_id').nullable().references('id').inTable('users').onDelete('SET NULL')
      table
        .uuid('conversation_id')
        .nullable()
        .references('id')
        .inTable('assistant_conversations')
        .onDelete('SET NULL')
      // The UI message id (AI SDK), unique inside its conversation.
      table.string('message_id', 64).notNullable()
      table.string('rating', 8).notNullable()
      // Why a 👎 ('wrong_number', 'misunderstood', ...): see AssistantFeedbackReason.
      table.jsonb('reasons').notNullable().defaultTo('[]')
      table.string('comment', 500).nullable()
      // The question and the answer as the person saw them (null after 180 days).
      table.jsonb('snapshot').nullable()
      // When the snapshot was taken (a new rating takes it again): the 180 days count from it.
      table.timestamp('snapshot_at', { useTz: true }).nullable()
      // What answered: to compare models, efforts, screens and prompt versions.
      table.string('model', 120).nullable()
      table.string('effort', 16).nullable()
      table.string('page', 60).nullable()
      table.string('prompt_version', 16).nullable()
      table.jsonb('tools').notNullable().defaultTo('[]')
      // The super users' triage.
      table.string('status', 16).notNullable().defaultTo('new')
      table.string('review_note', 1000).nullable()
      table.uuid('reviewed_by_id').nullable().references('id').inTable('users').onDelete('SET NULL')
      table.timestamp('reviewed_at', { useTz: true }).nullable()
      table.timestamp('created_at', { useTz: true }).notNullable()
      table.timestamp('updated_at', { useTz: true }).notNullable()

      table.unique(['conversation_id', 'message_id'])
      table.index(['store_id', 'created_at'])
      table.index(['created_at'])
      table.index(['status', 'created_at'])
      table.index(['snapshot_at'])
    })

    // A conversation deleted by any path (the person, their account removed)
    // takes the answers kept with its ratings; the ratings stay. OR REPLACE:
    // migration:fresh drops the tables but not the functions.
    this.schema.raw(`
      CREATE OR REPLACE FUNCTION assistant_feedback_forget_conversation() RETURNS trigger AS $$
      BEGIN
        UPDATE assistant_feedback
          SET snapshot = NULL, snapshot_at = NULL, comment = NULL, updated_at = now()
          WHERE conversation_id = OLD.id;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;
    `)
    this.schema.raw(`
      CREATE TRIGGER assistant_feedback_forget_conversation
        BEFORE DELETE ON assistant_conversations
        FOR EACH ROW EXECUTE FUNCTION assistant_feedback_forget_conversation();
    `)

    // "Quem mais usa": usage per person and period.
    this.schema.alterTable('assistant_usages', (table) => {
      table.index(['user_id', 'created_at'])
      table.index(['created_at'])
    })
  }

  async down() {
    this.schema.alterTable('assistant_usages', (table) => {
      table.dropIndex(['user_id', 'created_at'])
      table.dropIndex(['created_at'])
    })
    this.schema.raw(
      'DROP TRIGGER IF EXISTS assistant_feedback_forget_conversation ON assistant_conversations'
    )
    this.schema.raw('DROP FUNCTION IF EXISTS assistant_feedback_forget_conversation()')
    this.schema.dropTable('assistant_feedback')
  }
}
