import { test } from '@japa/runner'
import StoreRole from '#enums/store_role'
import PartnerMemberRole from '#enums/partner_member_role'
import { ONLINE_WINDOW_MS } from '#helpers/user_activity'
import {
  holdsManagement,
  presentMembers,
  roleChange,
  type MemberRow,
  type Membership,
} from '#team/members'

const NOW = Date.parse('2026-12-19T15:00:00Z')

function row(overrides: Partial<MemberRow> = {}): MemberRow {
  return {
    id: 'u1',
    name: 'Ana',
    email: 'ana@example.com',
    avatar_url: null,
    avatar_blur: null,
    invite_pending: false,
    email_verified_at: null,
    last_seen_at: null,
    super_user: false,
    role: StoreRole.ATTENDANT,
    created_at: new Date('2026-12-01T12:00:00Z'),
    disabled_at: null,
    partner_role: null,
    partner_id: null,
    partner_name: null,
    ...overrides,
  }
}

const membership = (overrides: Partial<Membership> = {}): Membership => ({
  role: StoreRole.ATTENDANT,
  disabled_at: null,
  partner_id: null,
  partner_role: null,
  ...overrides,
})

test.group('Team rules / presentMembers', () => {
  test('managers first, then attendants, kitchen and partners, by name', ({ assert }) => {
    const members = presentMembers(
      [
        row({ id: 'p', name: 'Zé', role: StoreRole.PARTNER }),
        row({ id: 'k', name: 'Bia', role: StoreRole.KITCHEN }),
        row({ id: 'a2', name: 'Érica', role: StoreRole.ATTENDANT }),
        row({ id: 'a1', name: 'Eduardo', role: StoreRole.ATTENDANT }),
        row({ id: 'm', name: 'Yara', role: StoreRole.MANAGER }),
      ],
      new Map(),
      NOW
    )

    assert.deepEqual(
      members.map((member) => member.id),
      ['m', 'a1', 'a2', 'k', 'p']
    )
  })

  test('online only when seen lately and the access is on', ({ assert }) => {
    const lately = new Date(NOW - ONLINE_WINDOW_MS + 1000)
    const [on, off, old] = presentMembers(
      [
        row({ id: 'on', name: 'A', last_seen_at: lately }),
        row({ id: 'off', name: 'B', last_seen_at: lately, disabled_at: new Date(NOW) }),
        row({ id: 'old', name: 'C', last_seen_at: new Date(NOW - ONLINE_WINDOW_MS - 1000) }),
      ],
      new Map(),
      NOW
    )

    assert.isTrue(on.online)
    assert.isFalse(off.online)
    assert.isNotNull(off.disabledAt)
    assert.isFalse(old.online)
  })

  test('the invite expiry shows only while the invite is pending', ({ assert }) => {
    const expiry = new Map([
      ['pending', new Date('2026-12-26T12:00:00Z')],
      ['accepted', new Date('2026-12-26T12:00:00Z')],
    ])
    const [accepted, pending] = presentMembers(
      [row({ id: 'accepted', name: 'A' }), row({ id: 'pending', name: 'B', invite_pending: true })],
      expiry,
      NOW
    )

    assert.isNull(accepted.inviteExpiresAt)
    assert.equal(pending.inviteExpiresAt?.slice(0, 10), '2026-12-26')
  })

  test('a partner member carries the partner', ({ assert }) => {
    const [member] = presentMembers(
      [
        row({
          role: StoreRole.PARTNER,
          partner_id: 'p1',
          partner_name: 'Banca',
          partner_role: PartnerMemberRole.MANAGER,
        }),
      ],
      new Map(),
      NOW
    )

    assert.deepEqual(member.partner, { id: 'p1', name: 'Banca' })
    assert.equal(member.partnerRole, PartnerMemberRole.MANAGER)
  })
})

test.group('Team rules / management', () => {
  test('only an active manager holds the management', ({ assert }) => {
    assert.isTrue(holdsManagement(membership({ role: StoreRole.MANAGER })))
    assert.isFalse(
      holdsManagement(membership({ role: StoreRole.MANAGER, disabled_at: new Date() }))
    )
    assert.isFalse(holdsManagement(membership({ role: StoreRole.ATTENDANT })))
  })
})

test.group('Team rules / roleChange', () => {
  const partner = membership({
    role: StoreRole.PARTNER,
    partner_id: 'p1',
    partner_role: PartnerMemberRole.ATTENDANT,
  })

  test('the same role is no change', ({ assert }) => {
    assert.isNull(
      roleChange(membership(), { role: StoreRole.ATTENDANT }, PartnerMemberRole.ATTENDANT)
    )
    assert.isNull(roleChange(partner, { role: StoreRole.PARTNER }, PartnerMemberRole.ATTENDANT))
    assert.isNull(
      roleChange(partner, { role: StoreRole.PARTNER, partnerId: 'p1' }, PartnerMemberRole.ATTENDANT)
    )
  })

  test('another role drops the partner', ({ assert }) => {
    assert.deepEqual(
      roleChange(partner, { role: StoreRole.KITCHEN }, PartnerMemberRole.ATTENDANT),
      { partnerRole: null, keepsPartner: false }
    )
  })

  test('a partner keeps theirs unless another or a new one is asked', ({ assert }) => {
    assert.deepEqual(
      roleChange(
        partner,
        { role: StoreRole.PARTNER, partnerRole: PartnerMemberRole.MANAGER },
        PartnerMemberRole.ATTENDANT
      ),
      { partnerRole: PartnerMemberRole.MANAGER, keepsPartner: true }
    )
    assert.deepEqual(
      roleChange(
        partner,
        { role: StoreRole.PARTNER, partnerId: 'p2' },
        PartnerMemberRole.ATTENDANT
      ),
      { partnerRole: PartnerMemberRole.ATTENDANT, keepsPartner: false }
    )
    // A new partner is a change even when nothing else is.
    assert.deepEqual(
      roleChange(
        partner,
        { role: StoreRole.PARTNER, newPartner: true },
        PartnerMemberRole.ATTENDANT
      ),
      { partnerRole: PartnerMemberRole.ATTENDANT, keepsPartner: false }
    )
  })

  test('becoming a partner takes the default role inside it', ({ assert }) => {
    assert.deepEqual(
      roleChange(
        membership(),
        { role: StoreRole.PARTNER, partnerId: 'p1' },
        PartnerMemberRole.ATTENDANT
      ),
      { partnerRole: PartnerMemberRole.ATTENDANT, keepsPartner: false }
    )
  })
})
