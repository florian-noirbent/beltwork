import type { BotProfileConfig } from '@beltwork/game-config'
import { planNextSession } from './bot-schedule.js'
import {
  claimSession,
  countSessionsOfDay,
  deleteSessionsBefore,
  findDueBots,
  findOverdueBots,
  interruptAbandonedSessions,
  saveNextSession,
  type DueBot,
} from './bot-store.js'
import { playSession, type BotsDeps } from './play-session.js'
import { reconcilePopulation } from './population-loop.js'

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/** Time between two steps of the orchestrator: how late a session may start, at most. */
export const STEP_INTERVAL_MS = MINUTE_MS

/** Time between two runs of the population loop. Its first run is at the first step. */
export const POPULATION_INTERVAL_MS = DAY_MS

/** Time between two deletions of old records. */
const CLEANUP_INTERVAL_MS = DAY_MS

/** A session that has waited longer than this for a free place is planned again. */
const MAX_SESSION_DELAY_MS = 30 * MINUTE_MS

/**
 * Plays the bots while its process leads: keeps their number (`reconcilePopulation`), starts the
 * sessions that are due and deletes old records. All of its state but the sessions in progress is
 * in the database. One instance lives for one lead (`runBots`).
 */
export class BotOrchestrator {
  /** The sessions in progress, by session id. */
  private readonly running = new Map<string, Promise<void>>()
  private recovered = false
  private nextPopulationAt = 0
  private nextCleanupAt = 0

  /**
   * @param deps What the bots process works with.
   * @param stop Aborts when the sessions must end: the process stops, or lost the lead.
   */
  constructor(
    private readonly deps: BotsDeps,
    private readonly stop: AbortSignal,
  ) {}

  /** How many sessions are in progress. */
  get runningSessions(): number {
    return this.running.size
  }

  /**
   * Does what is due now. The first step also takes over from the process that led before: it marks
   * the sessions left running as interrupted and plans the overdue ones again, each from its own
   * profile, so that the end of a long stop does not bring every bot online at once.
   *
   * A part that fails is logged and tried again by a later step, and does not keep the others from
   * running.
   */
  async step(): Promise<void> {
    const now = this.deps.services.clock.now().getTime()
    if (!this.recovered) {
      this.recovered = await this.attempt('recover', async () => {
        await this.interruptAbandoned()
        await this.replanOverdue(now)
      })
      if (!this.recovered) {
        return
      }
    }
    if (now >= this.nextPopulationAt && !this.stop.aborted) {
      const isDone = await this.attempt('population', () =>
        reconcilePopulation(this.deps, this.stop),
      )
      this.nextPopulationAt = now + (isDone ? POPULATION_INTERVAL_MS : STEP_INTERVAL_MS)
    }
    if (!this.stop.aborted) {
      await this.attempt('sessions', async () => {
        // A session whose end could not be stored would keep its bot from playing.
        await this.interruptAbandoned()
        await this.replanOverdue(now - MAX_SESSION_DELAY_MS)
        await this.startDueSessions()
      })
    }
    if (now >= this.nextCleanupAt && !this.stop.aborted) {
      const isDone = await this.attempt('cleanup', () => this.deleteOldRecords(now))
      this.nextCleanupAt = isDone ? now + CLEANUP_INTERVAL_MS : now
    }
  }

  /** Resolves when no session is in progress. */
  async drain(): Promise<void> {
    await Promise.all(this.running.values())
  }

  /** Runs a part of a step, and logs its error. */
  private async attempt(part: string, work: () => Promise<void>): Promise<boolean> {
    try {
      await work()
      return true
    } catch (error) {
      this.deps.services.logger.error({ err: error, part }, 'bots_step_failed')
      return false
    }
  }

  private async interruptAbandoned(): Promise<void> {
    const { services } = this.deps
    const count = await interruptAbandonedSessions(
      services.db,
      [...this.running.keys()],
      services.clock.now(),
    )
    if (count > 0) {
      services.logger.warn({ count }, 'bot_sessions_interrupted')
    }
  }

  /** Plans again, from now on, the sessions that were due before an instant. */
  private async replanOverdue(dueBefore: number): Promise<void> {
    const { services } = this.deps
    const now = services.clock.now()
    for (const { playerId, profileId } of await findOverdueBots(services.db, new Date(dueBefore))) {
      const profile = this.profileOf(profileId)
      if (profile !== undefined) {
        const playedToday = await countSessionsOfDay(services.db, playerId, now)
        await saveNextSession(services.db, playerId, this.plan(profile, now, playedToday, 0))
      }
    }
  }

  private async startDueSessions(): Promise<void> {
    const { services, config } = this.deps
    const free = config.population.max_concurrent_sessions - this.running.size
    if (free <= 0) {
      return
    }
    for (const bot of await findDueBots(services.db, services.clock.now(), free)) {
      if (this.stop.aborted) {
        return
      }
      const profile = this.profileOf(bot.profileId)
      if (profile !== undefined) {
        await this.startSession(bot, profile)
      }
    }
  }

  private async startSession(bot: DueBot, profile: BotProfileConfig): Promise<void> {
    const { services, config, random } = this.deps
    const startedAt = services.clock.now()
    const minutes = bot.nextSessionMinutes ?? profile.session_minutes.min
    // Whole minutes would end every session on the same second as it started.
    const plannedEndAt = new Date(
      startedAt.getTime() + minutes * MINUTE_MS + Math.floor(random() * MINUTE_MS),
    )
    // The next session is planned from the end of this one, on whose day this one counts only when
    // it also started on it.
    const isSameDay =
      Math.floor(startedAt.getTime() / DAY_MS) === Math.floor(plannedEndAt.getTime() / DAY_MS)
    const playedToday = isSameDay
      ? (await countSessionsOfDay(services.db, bot.playerId, startedAt)) + 1
      : 0
    const breakMs = config.population.min_minutes_between_sessions * MINUTE_MS
    const id = await claimSession(services.db, {
      bot,
      startedAt,
      plannedEndAt,
      next: this.plan(profile, plannedEndAt, playedToday, breakMs),
    })
    if (id === null) {
      return
    }
    const session = playSession(
      this.deps,
      { id, bot, profile, startedAt, plannedEndAt },
      this.stop,
    ).finally(() => this.running.delete(id))
    this.running.set(id, session)
  }

  private async deleteOldRecords(now: number): Promise<void> {
    const { services, config } = this.deps
    const count = await deleteSessionsBefore(
      services.db,
      new Date(now - config.ai.log_retention_days * DAY_MS),
    )
    services.logger.info({ count }, 'bot_sessions_deleted')
  }

  private plan(profile: BotProfileConfig, after: Date, playedToday: number, minBreakMs: number) {
    return planNextSession({
      profile,
      after,
      playedToday,
      minBreakMs,
      random: this.deps.random,
    })
  }

  /** The profile of a bot. The population loop gives another to a bot whose profile is gone. */
  private profileOf(profileId: string): BotProfileConfig | undefined {
    return this.deps.config.profiles.find((profile) => profile.id === profileId)
  }
}
