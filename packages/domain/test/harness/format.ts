import type { EconomyRun } from './run.js'
import type { EconomyReport } from './report.js'

/**
 * The text form of the report of the economy harness (roadmap item `P7-06`): plain tables, one
 * section per part of the report, in the order and with the columns that `README.md` next to this
 * file documents. Credits are whole credits, times are hours or minutes, and shares are percent.
 */

/**
 * Formats the report of a run.
 *
 * @param run The run, for its options and bots.
 * @param report Its report.
 * @returns The text, ending with a line break.
 */
export function formatReport(run: EconomyRun, report: EconomyReport): string {
  return [
    header(run),
    weeksSection(report),
    contractsSection(report),
    ledgerSection(run, report),
    tripsSection(report),
    hubsSection(report),
    botsSection(report),
    moneySection(report),
    goodsSection(report),
    refusalsSection(report),
  ].join('\n')
}

function header(run: EconomyRun): string {
  const { options } = run
  const players = options.players
  const change =
    players.changesAtWeek === null
      ? `${String(players.initial)} daily active players`
      : `${String(players.initial)} daily active players, ${String(players.changed)} from week ${String(players.changesAtWeek + 1)}`
  return [
    '# Economy harness report',
    '',
    `Weeks: ${String(options.weeks)}. ${change}. Delivery policy: ${options.policy}.`,
    `Cycler seed: ${options.cyclerSeed ?? run.world.rules.contracts.cyclerSeed}.`,
    `Hub stock drift: ${options.drift ? `half-life ${hours(options.drift.halfLifeMs / 3_600_000)} h (not a rule of the game)` : 'none (the rule of the game, D21)'}.`,
    '',
    table(
      ['bot', 'role', 'label', 'position', 'joins in week'],
      run.bots.map((bot) => [
        bot.profile.id,
        bot.profile.role,
        bot.profile.label,
        `${String(bot.profile.position.x)},${String(bot.profile.position.y)}`,
        String(bot.profile.joinsAtWeek + 1),
      ]),
    ),
  ].join('\n')
}

function weeksSection(report: EconomyReport): string {
  return section(
    'Weeks',
    table(
      ['week', 'opens', 'DAU', 'cycler path', 'budgets', 'issued', 'money supply', 'per player'],
      report.weeks.map((week) => [
        String(week.index + 1),
        new Date(week.opensAt).toISOString().slice(0, 10),
        String(week.dailyActivePlayers),
        `${week.path.direction} ${point(week.path.entry)} to ${point(week.path.exit)}`,
        credits(week.budgetsCredits),
        credits(week.issuedCredits),
        credits(week.moneySupply),
        credits(week.moneySupplyPerPlayer),
      ]),
    ),
  )
}

function contractsSection(report: EconomyReport): string {
  const rows = report.weeks.flatMap((week) =>
    week.contracts.map((contract) => [
      String(week.index + 1),
      `${contract.hubId}/${contract.resourceId}`,
      credits(contract.budgetCredits),
      credits(contract.rewardPerUnit),
      String(contract.demandUnits),
      String(contract.deliveredUnits),
      percent(contract.fillRatio),
      contract.filledAfterHours === null
        ? '-'
        : `${hours(contract.filledAfterHours)}${contract.filledOnTarget ? ' (on target)' : ''}`,
      contract.stepPermille === null ? '-' : String(contract.stepPermille),
      contract.atLimit ?? '-',
      contract.topContributor
        ? `${contract.topContributor.botId} ${percent(contract.topContributor.share)}`
        : '-',
    ]),
  )
  const limits = [...report.weeksAtLimit]
    .map(([resourceId, weeks]) => `${resourceId} ${String(weeks)}`)
    .join(', ')
  const totals = report.contractors
  return section(
    'Contracts',
    [
      table(
        [
          'week',
          'contract',
          'budget',
          'reward',
          'demand',
          'delivered',
          'filled',
          'filled after h',
          'step',
          'limit',
          'top contributor',
        ],
        rows,
      ),
      '',
      `Weeks at a limit of the price range: ${limits}.`,
      `Delivering bots received ${credits(totals.credits)} credits for ${String(totals.units)} units, ${totals.creditsPerUnit === null ? '-' : credits(totals.creditsPerUnit)} per unit.`,
    ].join('\n'),
  )
}

function ledgerSection(run: EconomyRun, report: EconomyReport): string {
  const target = run.world.rules.contracts.sinkFaucetTarget
  const kinds = [
    'starting_grant',
    'hub_sale',
    'contract_reward',
    'hub_purchase',
    'commission',
  ] as const
  const outside = report.weeks.filter(
    (week) => week.targetCheck === 'below' || week.targetCheck === 'above',
  )
  return section(
    'Faucets and sinks',
    [
      table(
        ['week', ...kinds, 'hubs net', 'ratio', 'gross ratio', 'target', 'destroyed'],
        report.weeks.map((week) => [
          String(week.index + 1),
          ...kinds.map((kind) => credits(week.entries.get(kind) ?? 0)),
          credits(week.hubNetCredits),
          week.ratioPermille === null ? '-' : String(week.ratioPermille),
          week.grossRatioPermille === null ? '-' : String(week.grossRatioPermille),
          week.targetCheck ?? '-',
          [...week.unitsDestroyed]
            .map(([resourceId, units]) => `${resourceId} ${String(units)}`)
            .join(', '),
        ]),
      ),
      '',
      target === null
        ? 'The config sets no sink_faucet_target: the ratio is reported alone.'
        : `sink_faucet_target: ${String(target.minPermille)} to ${String(target.maxPermille)}. Weeks outside it: ${
            outside.length === 0
              ? 'none'
              : outside
                  .map((week) => `${String(week.index + 1)} (${week.targetCheck ?? ''})`)
                  .join(', ')
          }.`,
    ].join('\n'),
  )
}

function tripsSection(report: EconomyReport): string {
  const rows = report.weeks.flatMap((week) =>
    week.tripTimes.map((times) => [
      String(week.index + 1),
      times.botId,
      String(times.trips),
      minutes(times.meanOutboundMinutes),
      minutes(times.meanTotalMinutes),
    ]),
  )
  return section(
    'Delivery trips',
    [
      table(['week', 'bot', 'trips', 'mean outbound min', 'mean total min'], rows),
      '',
      'By station position over the run:',
      table(
        ['position', 'trips', 'mean outbound min', 'mean total min'],
        report.positions.map((line) => [
          line.position,
          String(line.trips),
          minutes(line.meanOutboundMinutes),
          minutes(line.meanTotalMinutes),
        ]),
      ),
    ].join('\n'),
  )
}

function hubsSection(report: EconomyReport): string {
  return section(
    'Hubs',
    table(
      [
        'commodity',
        'seed',
        'max',
        'final',
        'min',
        'highest',
        'spot',
        'bid',
        'h full',
        'h empty',
        'full from h',
        'sold',
        'bought',
        'paid net',
        'bound',
        'drift',
      ],
      report.commodities.map((line) => [
        `${line.hubId}/${line.resourceId}`,
        String(line.seedStock),
        String(line.maxStock),
        String(line.finalStock),
        String(line.minStock),
        String(line.highestStock),
        line.finalSpot.toFixed(1),
        line.finalBid.toFixed(1),
        String(line.hoursFull),
        String(line.hoursEmpty),
        line.firstFullAfterHours === null ? '-' : String(line.firstFullAfterHours),
        String(line.unitsSold),
        String(line.unitsBought),
        credits(line.netPaidCredits),
        credits(line.boundCredits),
        String(line.driftUnits),
      ]),
    ),
  )
}

function botsSection(report: EconomyReport): string {
  return section(
    'Bots',
    [
      table(
        [
          'bot',
          'earned',
          'per hour',
          'per unit',
          'sold',
          'bought',
          'delivered',
          'rig loads',
          'storage full',
          'factory load',
          'net worth',
          'share',
        ],
        report.bots.map((bot) => [
          bot.botId,
          credits(bot.earnedCredits),
          credits(bot.creditsPerHour),
          bot.creditsPerUnit === null ? '-' : credits(bot.creditsPerUnit),
          String(bot.unitsSold),
          String(bot.unitsBought),
          String(bot.unitsDelivered),
          String(bot.rigLoads),
          String(bot.storageFullRefusals),
          [...bot.factoryLoad]
            .map(([building, load]) => `${building} ${percent(load)}`)
            .join(', ') || '-',
          credits(bot.netWorth.totalCredits),
          percent(bot.wealthShare),
        ]),
      ),
      '',
      `Gini coefficient of net worth: ${report.wealthGini.toFixed(2)}.`,
      '',
      'Rig round trips by asteroid template, mean minutes:',
      table(
        ['bot', 'trips'],
        report.bots
          .filter((bot) => bot.rigTripMinutes.size > 0)
          .map((bot) => [
            bot.botId,
            [...bot.rigTripMinutes]
              .map(([templateId, value]) => `${templateId} ${value.toFixed(1)}`)
              .join(', '),
          ]),
      ),
    ].join('\n'),
  )
}

function moneySection(report: EconomyReport): string {
  return section(
    'Money supply by day',
    [
      table(
        ['day', 'money supply', 'per player'],
        report.moneyByDay.map((day) => [
          new Date(day.at).toISOString().slice(0, 10),
          credits(day.moneySupply),
          credits(day.perPlayer),
        ]),
      ),
      '',
      `Growth per daily active player and week: ${credits(report.moneyGrowthPerPlayerWeek)} credits.`,
    ].join('\n'),
  )
}

function goodsSection(report: EconomyReport): string {
  return section(
    'Goods by cause',
    table(
      [
        'resource',
        'start',
        'kits',
        'mined',
        'station process',
        'construction',
        'delivered',
        'drift',
        'end',
      ],
      report.goods.map((line) => [
        line.resourceId,
        String(line.start),
        String(line.startingKits),
        String(line.mined),
        String(line.stationProcess),
        String(line.construction),
        String(line.delivered),
        String(line.drift),
        String(line.end),
      ]),
    ),
  )
}

function refusalsSection(report: EconomyReport): string {
  return section(
    'Refusals',
    table(
      ['bot action code', 'count'],
      [...report.refusals]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, count]) => [key, String(count)]),
    ),
  )
}

function section(title: string, body: string): string {
  return `\n## ${title}\n\n${body}\n`
}

/** A table with a header row, its columns padded to their widest cell. */
export function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = head.map((cell, column) =>
    Math.max(cell.length, ...rows.map((row) => (row[column] ?? '').length)),
  )
  const line = (cells: readonly string[]) =>
    `| ${cells.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(' | ')} |`
  return [line(head), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)].join('\n')
}

function credits(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

function percent(share: number): string {
  return `${(100 * share).toFixed(1)}%`
}

function hours(value: number): string {
  return value.toFixed(1)
}

function minutes(value: number | null): string {
  return value === null ? '-' : value.toFixed(1)
}

function point(position: { readonly x: number; readonly y: number }): string {
  return `(${Math.round(position.x)}, ${Math.round(position.y)})`
}
