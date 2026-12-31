/**
 * The dashboards of the game, as SQL on the views of the schema `analytics` (ADR-0021).
 * `create-dashboards.mjs` writes them to Metabase.
 *
 * Variables of the SQL: `split` draws one series per platform or status, `platform` and `status` keep
 * one of them, `since` leaves out the days before it, or the players who started before it
 * (`sinceFirstDay`). A dashboard shows the filters its cards use.
 */

/** The series of a card, from the choice in the filter "Compare by". */
const segment = (platform, status) =>
  `case {{split}} when 'Platform' then ${platform} when 'Status' then ${status} else 'All players' end`

/** Leaves out today, which would end every chart with a drop. */
const isOver = "and day < (now() at time zone 'UTC')::date"

const filters = (platform, status, day) =>
  [
    'not is_bot',
    `[[and ${platform} = {{platform}}]]`,
    `[[and ${status} = {{status}}]]`,
    `[[and ${day} >= {{since}}]]`,
    ...(day === 'day' ? [isOver] : []),
  ].join('\n  ')

/** The title of a card says what its axes are. */
const chart = (display, dimensions, metric, format = {}) => ({
  display,
  settings: {
    'graph.dimensions': dimensions,
    'graph.metrics': [metric],
    'graph.x_axis.labels_enabled': false,
    'graph.y_axis.labels_enabled': false,
    ...format,
  },
})
const line = (x, y, format) => chart('line', [x, 'segment'], y, format)
const bar = (x, y, format) => chart('bar', [x, 'segment'], y, format)
const percent = (column) => ({
  column_settings: { [`["name","${column}"]`]: { number_style: 'percent', decimals: 0 } },
  'graph.y_axis.min': 0,
  'graph.y_axis.auto_range': false,
  'graph.y_axis.max': 1,
})
const table = (settings = {}) => ({ display: 'table', settings })

const HALF = { width: 12, height: 7 }
const FULL = { width: 24, height: 8 }
const NUMBER = { width: 6, height: 3 }

export const dashboards = [
  {
    name: 'Beltwork: Activity',
    description:
      'Who plays, how long and how often. Days are UTC days, today is left out until it is over, and so are bots. A session ends after 30 minutes without play.',
    cards: [
      ...[
        ['Players yesterday', 1],
        ['Players in the last 7 days', 7],
        ['Players in the last 30 days', 30],
      ].map(([name, days]) => ({
        name,
        ...NUMBER,
        display: 'scalar',
        sql: `select count(distinct player) as players
from analytics.player_days
where day between (now() at time zone 'UTC')::date - ${days} and (now() at time zone 'UTC')::date - 1
  and not is_bot
  [[and platform = {{platform}}]]
  [[and status = {{status}}]]`,
      })),
      {
        name: 'New players in the last 7 days',
        ...NUMBER,
        display: 'scalar',
        sql: `select count(*) as players
from analytics.players
where cohort_day between (now() at time zone 'UTC')::date - 7 and (now() at time zone 'UTC')::date - 1
  and not is_bot
  [[and platform = {{platform}}]]
  [[and last_status = {{status}}]]`,
      },
      {
        name: 'Daily active players',
        ...FULL,
        ...line('day', 'players'),
        sql: `select day, ${segment('platform', 'status')} as segment, count(distinct player) as players
from analytics.player_days
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'New players per day',
        description: 'By first platform and latest status.',
        ...HALF,
        ...bar('day', 'players', { 'stackable.stack_type': 'stacked' }),
        sql: `select cohort_day as day, ${segment('platform', 'last_status')} as segment, count(*) as players
from analytics.players
where ${filters('platform', 'last_status', 'cohort_day')}
  and cohort_day < (now() at time zone 'UTC')::date
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Stickiness: daily players as a share of the players of 7 days',
        description: 'Follows the filters, but not "Compare by".',
        ...HALF,
        ...chart('line', ['day'], 'stickiness', { ...percent('stickiness') }),
        sql: `with played as (
  select distinct day, player from analytics.player_days
  where not is_bot
    [[and platform = {{platform}}]]
    [[and status = {{status}}]]
)
select today.day,
  count(distinct today.player)::numeric
    / (select count(distinct week.player) from played week where week.day between today.day - 6 and today.day)
    as stickiness
from played today
where today.day < (now() at time zone 'UTC')::date [[and today.day >= {{since}}]]
group by today.day
order by today.day`,
      },
      {
        name: 'Median session length, in minutes',
        ...HALF,
        ...line('day', 'minutes'),
        sql: `select day, ${segment('platform', 'status')} as segment,
  percentile_cont(0.5) within group (order by minutes) as minutes
from analytics.sessions
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Time played per player and day, in minutes',
        ...HALF,
        ...line('day', 'minutes'),
        sql: `select day, ${segment('platform', 'status')} as segment, round(avg(play_minutes), 1) as minutes
from analytics.player_days
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Sessions per player and day',
        ...HALF,
        ...line('day', 'sessions'),
        sql: `select day, ${segment('platform', 'status')} as segment, round(avg(sessions), 2) as sessions
from analytics.player_days
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Length of the sessions',
        ...HALF,
        ...bar('length', 'sessions'),
        sql: `select case
    when minutes < 1 then '1. under 1 min'
    when minutes < 5 then '2. 1 to 5 min'
    when minutes < 15 then '3. 5 to 15 min'
    when minutes < 30 then '4. 15 to 30 min'
    when minutes < 60 then '5. 30 to 60 min'
    else '6. over 1 hour'
  end as length,
  ${segment('platform', 'status')} as segment, count(*) as sessions
from analytics.sessions
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
    ],
  },
  {
    name: 'Beltwork: Retention and drop-off',
    sinceFirstDay: true,
    description:
      'Who comes back, and where the others stop. A player came back on a day when a session started on it. "Left" means 7 days without play. Bots are left out.',
    cards: [
      {
        name: 'Retention by day',
        description:
          'The share of the players who came back exactly N days after their first day. The status is the one from before that day.',
        ...FULL,
        ...line('day_number', 'retention', percent('retention')),
        sql: `select day_number, ${segment('platform', 'status')} as segment,
  avg(returned_on_day::int) as retention, count(*) as players
from analytics.retention
where ${filters('platform', 'status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Retention by weekly cohort',
        description: 'Rows are the week of the first day, columns the days since.',
        ...FULL,
        ...table({
          'table.pivot': true,
          'table.pivot_column': 'day_number',
          'table.cell_column': 'retention',
          column_settings: { '["name","retention"]': { number_style: 'percent', decimals: 0 } },
        }),
        sql: `select cohort_week, day_number, avg(returned_on_day::int) as retention
from analytics.retention
where ${filters('platform', 'status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Still playing after N days',
        description:
          'The share who came back on day N or later. Only holds the players who had at least 7 more days to come back.',
        ...HALF,
        ...line('day_number', 'still_playing', percent('still_playing')),
        sql: `select day_number, ${segment('platform', 'status')} as segment,
  avg(returned_on_or_after::int) as still_playing
from analytics.retention
where ${filters('platform', 'status', 'cohort_day')}
  and cohort_day + day_number + 7 < (now() at time zone 'UTC')::date
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Account age when they left, in days',
        ...HALF,
        ...bar('days', 'players'),
        sql: `select (coalesce(last_activity_at, created_at) at time zone 'UTC')::date - cohort_day as days,
  ${segment('platform', 'last_status')} as segment, count(*) as players
from analytics.players
where has_left and ${filters('platform', 'last_status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Last milestone of the players who left',
        description: 'Where they stopped, in the order of the milestones.',
        ...HALF,
        ...bar('milestone', 'players'),
        sql: `select lpad(coalesce(last_step, 0)::text, 2, '0') || '. ' || last_milestone as milestone,
  ${segment('platform', 'last_status')} as segment, count(*) as players
from analytics.players
where has_left and ${filters('platform', 'last_status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Sessions before they left',
        ...HALF,
        ...bar('sessions', 'players'),
        sql: `select case
    when sessions >= 20 then '20 or more'
    when sessions >= 10 then '10 to 19'
    when sessions >= 5 then '05 to 09'
    else lpad(sessions::text, 2, '0')
  end as sessions,
  ${segment('platform', 'last_status')} as segment, count(*) as players
from analytics.players
where has_left and ${filters('platform', 'last_status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
    ],
  },
  {
    name: 'Beltwork: Progress',
    sinceFirstDay: true,
    description:
      'Milestones, and progress by account age. The status is the latest one in the cards about milestones. Charts by account age only hold the players who still played at that age. Bots are left out.',
    cards: [
      {
        name: 'Share of the players who reached each milestone',
        ...FULL,
        ...bar('milestone', 'reached', percent('reached')),
        sql: `select lpad(step::text, 2, '0') || '. ' || title as milestone,
  ${segment('platform', 'last_status')} as segment, avg(reached::int) as reached
from analytics.milestones
where ${filters('platform', 'last_status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
      ...[
        ['First mission: minutes until the first rig leaves', 'send_rig', 'minutes_since_start', 1],
        ['Contracts open: days since the start', 'open_contracts', 'minutes_since_start', 1440],
        [
          'First contract delivery: days since the start',
          'first_contract_delivery',
          'minutes_since_start',
          1440,
        ],
        ['First contract delivery: hours played', 'first_contract_delivery', 'play_minutes', 60],
      ].map(([name, milestone, column, divisor]) => ({
        name,
        description:
          'The median by week of the first day, of those who reached it. A recent week only holds its fastest players.',
        ...HALF,
        ...line('cohort_week', 'median'),
        sql: `select cohort_week, ${segment('platform', 'last_status')} as segment,
  round((percentile_cont(0.5) within group (order by ${column}) / ${divisor})::numeric, 1) as median
from analytics.milestones
where reached and milestone = '${milestone}'
  and ${filters('platform', 'last_status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      })),
      {
        name: 'Time to each milestone',
        description:
          'A quarter of those who reached it were faster than the first number, half faster than the median.',
        ...FULL,
        ...table(),
        sql: `select step, title as milestone, count(*) filter (where reached) as reached_by,
  round((percentile_cont(0.25) within group (order by minutes_since_start) / 60)::numeric, 1) as quarter_hours,
  round((percentile_cont(0.5) within group (order by minutes_since_start) / 60)::numeric, 1) as median_hours,
  round((percentile_cont(0.75) within group (order by minutes_since_start) / 60)::numeric, 1) as three_quarters_hours,
  round(percentile_cont(0.5) within group (order by play_minutes)::numeric, 1) as median_minutes_played
from analytics.milestones
where ${filters('platform', 'last_status', 'cohort_day')}
group by 1, 2
order by 1`,
      },
      ...[
        ['Median net worth by account age, in days', 'net_worth'],
        ['Median building levels by account age, in days', 'building_levels'],
        ['Median milestones reached by account age, in days', 'milestones_reached'],
      ].map(([name, column]) => ({
        name,
        ...HALF,
        ...line('account_age_days', 'median'),
        sql: `select account_age_days, ${segment('platform', 'status')} as segment,
  percentile_cont(0.5) within group (order by ${column}) as median
from analytics.player_days
where ${column} is not null and ${filters('platform', 'status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      })),
      {
        name: 'Median net worth by account age: weekly cohorts',
        description: 'One line for the players who started in each of the last 8 weeks.',
        ...HALF,
        ...chart('line', ['account_age_days', 'cohort'], 'median'),
        sql: `select account_age_days, cohort_week::text as cohort,
  percentile_cont(0.5) within group (order by net_worth) as median
from analytics.player_days
where net_worth is not null and cohort_week > (now() at time zone 'UTC')::date - 56
  and ${filters('platform', 'status', 'cohort_day')}
group by 1, 2
order by 1, 2`,
      },
    ],
  },
  {
    name: 'Beltwork: Market',
    description:
      'What the players trade, and what the market does. The cards about prices and contracts hold everyone, bots included, because they share one market, and follow no filter of players.',
    cards: [
      {
        name: 'Share of the active players who trade',
        ...HALF,
        ...line('day', 'traders', percent('traders')),
        sql: `select day, ${segment('platform', 'status')} as segment,
  avg((exists (
    select 1 from analytics.trades t where t.player = d.player and t.day = d.day
  ))::int) as traders
from analytics.player_days d
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Credits traded per day',
        ...HALF,
        ...bar('day', 'credits', { 'stackable.stack_type': 'stacked' }),
        sql: `select day, ${segment('platform', 'status')} as segment, sum(credits) as credits
from analytics.trades
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'What the players trade',
        ...FULL,
        ...table(),
        sql: `select resource, side, count(distinct player) as players, count(distinct trip) as trips,
  sum(quantity) as units, sum(credits) as credits, round(sum(credits) / sum(quantity), 2) as credits_per_unit
from analytics.trades
where ${filters('platform', 'status', 'day')}
group by 1, 2
order by credits desc`,
      },
      {
        name: 'Credits from sales per trader, by account age in days',
        ...HALF,
        ...line('account_age_days', 'credits'),
        sql: `select account_age_days, ${segment('platform', 'status')} as segment,
  round(sum(credits) / count(distinct player)) as credits
from analytics.trades
where side = 'sale' and ${filters('platform', 'status', 'day')}
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Credits traded: players against bots',
        description: 'Follows only the first day of the filters.',
        ...HALF,
        ...chart('bar', ['day', 'trader'], 'credits', { 'stackable.stack_type': 'stacked' }),
        sql: `select day, case when is_bot then 'Bots' else 'Players' end as trader, sum(credits) as credits
from analytics.trades
where day < (now() at time zone 'UTC')::date [[and day >= {{since}}]]
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Average price per resource and day',
        description: 'Over all hubs.',
        ...FULL,
        ...chart('line', ['day', 'resource'], 'price'),
        sql: `select day, resource, round(avg(price)::numeric, 2) as price
from analytics.market_prices
where true [[and day >= {{since}}]]
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Contracts: share of the demand delivered',
        description: 'The last week is still running.',
        ...HALF,
        ...chart('line', ['week', 'resource'], 'filled', { ...percent('filled') }),
        sql: `select week, resource, sum(committed_units) / nullif(sum(demand_units), 0) as filled
from analytics.contracts
where true [[and week >= {{since}}]]
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Contracts: deliverers per contract',
        ...HALF,
        ...chart('bar', ['week'], 'deliverers'),
        sql: `select week, round(avg(contributors), 1) as deliverers
from analytics.contracts
where true [[and week >= {{since}}]]
group by 1
order by 1`,
      },
    ],
  },
  {
    name: 'Beltwork: Purchases',
    withoutStatus: true,
    description:
      'What the players buy. The platform is the first one a player used, not where they paid. Renewals of VIP are not in it: Stripe and the app stores show them. Refunds are left out.',
    cards: [
      {
        name: 'Share of the new players who paid, by weekly cohort',
        description: 'Recent weeks have had less time to pay.',
        ...HALF,
        ...line('cohort_week', 'paid', {
          column_settings: { '["name","paid"]': { number_style: 'percent', decimals: 1 } },
        }),
        sql: `select cohort_week, ${segment('platform', "'All players'")} as segment,
  avg((first_paid_at is not null)::int) as paid
from analytics.players
where not is_bot
  [[and platform = {{platform}}]]
  [[and cohort_day >= {{since}}]]
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Purchases per day',
        ...HALF,
        ...chart('bar', ['day', 'product'], 'purchases', { 'stackable.stack_type': 'stacked' }),
        sql: `select day, product, count(*) as purchases
from analytics.purchases
where status = 'paid'
  [[and platform = {{platform}}]]
  [[and day >= {{since}}]]
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Account age at the purchase, in days',
        ...HALF,
        ...chart('bar', ['account_age_days', 'product'], 'purchases'),
        sql: `select account_age_days, product, count(*) as purchases
from analytics.purchases
where status = 'paid'
  [[and platform = {{platform}}]]
  [[and day >= {{since}}]]
group by 1, 2
order by 1, 2`,
      },
      {
        name: 'Sales by product and store',
        ...FULL,
        ...table(),
        sql: `select product, store, currency, count(*) as purchases, count(distinct player) as players,
  sum(amount) as amount
from analytics.purchases
where status = 'paid'
  [[and platform = {{platform}}]]
  [[and day >= {{since}}]]
group by 1, 2, 3
order by amount desc`,
      },
    ],
  },
]
