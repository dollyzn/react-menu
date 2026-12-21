import { test } from '@japa/runner'
import {
  conversion,
  dailySeries,
  hourlySeries,
  menuHealth,
  paceSeries,
  paymentMix,
  reportPeriod,
} from '#reports/sales'

test.group('reportPeriod', () => {
  test('counts the days and gives the period of the same length before it', ({ assert }) => {
    assert.deepEqual(reportPeriod('2026-12-01', '2026-12-07'), {
      from: '2026-12-01',
      to: '2026-12-07',
      days: 7,
      previous: { from: '2026-11-24', to: '2026-11-30' },
    })
    assert.equal(reportPeriod('2026-12-21', '2026-12-21').previous.from, '2026-12-20')
  })

  test('takes a leap year whole and refuses more', ({ assert }) => {
    assert.equal(reportPeriod('2028-01-01', '2028-12-31').days, 366)
    assert.throws(() => reportPeriod('2026-01-01', '2027-01-02'), /até um ano/)
  })
})

test.group('series', () => {
  test('fills the days and hours without sales with zeros', ({ assert }) => {
    const daily = dailySeries({ from: '2026-12-01', days: 3 }, [
      { date: '2026-12-02', orders: '2', revenue: '30.50' },
    ])
    assert.deepEqual(daily, [
      { date: '2026-12-01', orders: 0, revenue: 0 },
      { date: '2026-12-02', orders: 2, revenue: 30.5 },
      { date: '2026-12-03', orders: 0, revenue: 0 },
    ])
    const hourly = hourlySeries([{ hour: '18', orders: '4' }])
    assert.lengthOf(hourly, 24)
    assert.deepEqual(hourly[18], { hour: 18, orders: 4 })
    assert.equal(hourly[17].orders, 0)
  })

  test('the pace adds up by hour and stops today at the current hour', ({ assert }) => {
    const pace = paceSeries(
      [
        { hour: 10, revenue: '10.10' },
        { hour: 12, revenue: '5.20' },
      ],
      [{ hour: 11, revenue: '20' }],
      12
    )
    assert.deepEqual(pace[9], { hour: 9, today: 0, lastWeek: 0 })
    assert.deepEqual(pace[11], { hour: 11, today: 10.1, lastWeek: 20 })
    assert.deepEqual(pace[12], { hour: 12, today: 15.3, lastWeek: 20 })
    assert.deepEqual(pace[13], { hour: 13, today: null, lastWeek: 20 })
  })
})

test.group('overview numbers', () => {
  test('conversion is capped at 100% and null without visits', ({ assert }) => {
    assert.isNull(conversion(3, 0))
    assert.equal(conversion(1, 4), 0.25)
    assert.equal(conversion(5, 2), 1)
  })

  test('menu health tells paused from sold out', ({ assert }) => {
    const items = [
      { id: 'a', isAvailable: true, photoUrl: 'x' },
      { id: 'b', isAvailable: true, photoUrl: null },
      { id: 'c', isAvailable: false, photoUrl: 'x' },
    ]
    const capacities = new Map([
      ['b', 0],
      ['c', 0],
    ])
    assert.deepEqual(menuHealth(items, capacities), {
      items: 3,
      paused: 1,
      soldOut: 1,
      withoutPhoto: 1,
    })
  })
})

test.group('paymentMix', () => {
  test('lists receipts and what is still to receive, the largest first', ({ assert }) => {
    const rows = paymentMix(
      [
        { method: 'pix', counter_method: null, orders: '1', revenue: '10' },
        { method: 'counter', counter_method: 'cash', orders: '2', revenue: '40' },
      ],
      { orders: '1', revenue: '25' }
    )
    assert.deepEqual(
      rows.map((row) => [row.method, row.counterMethod, row.paid, row.revenue]),
      [
        ['counter', 'cash', true, 40],
        ['counter', null, false, 25],
        ['pix', null, true, 10],
      ]
    )
  })

  test('leaves out the open row when nothing is to receive', ({ assert }) => {
    assert.lengthOf(paymentMix([], { orders: '0', revenue: null }), 0)
    assert.lengthOf(paymentMix([], null), 0)
  })
})
