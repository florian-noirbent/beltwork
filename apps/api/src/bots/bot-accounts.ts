import type { Random01 } from '@beltwork/bots'
import type { BotProfileConfig, BotsConfig } from '@beltwork/game-config'
import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import { botPlayers, players, sessions } from '../db/schema.js'
import { buildGuestDisplayName } from '../services/auth.service.js'
import { createSessionForPlayer } from '../services/session.service.js'
import { createStationForPlayer } from '../services/station.service.js'
import type { AppServices } from '../types/api.js'
import { serializeSessionCookie } from '../utils/cookies.js'
import { generateBotName } from './bot-names.js'
import { isNameTaken } from './bot-store.js'
import { drawInt, drawWeighted } from './random.js'

/** Names tried before a creation gives up: far more than a world of any size needs. */
const MAX_NAME_ATTEMPTS = 100

/** A bot that was created. */
export type CreatedBot = {
  readonly playerId: string
  readonly displayName: string
  readonly profileId: string
}

/**
 * Creates a bot player: a player with a station and a wallet made as every new player's
 * (`createStationForPlayer`), and its row in `bot_players`.
 *
 * The player has `auth_type` `local`, so it counts as registered, with no email, no password and
 * no Google identity, so that no sign-in route leads to it.
 *
 * The player and the bot row are written in one transaction, so a player without its bot row, who
 * would count as real, cannot exist. The station follows in the transaction of its own service: a
 * crash in between leaves a bot without a station, which plays no session until
 * `createStationForPlayer` runs again for it (`completeBots`).
 *
 * Its first session is due at once, like that of a player who has just pressed "Start now".
 *
 * @param services App services.
 * @param config `bots.json`.
 * @param random Random source.
 * @returns The bot.
 */
export async function createBot(
  services: AppServices,
  config: Pick<BotsConfig, 'population' | 'profiles'>,
  random: Random01,
): Promise<CreatedBot> {
  const profile = drawWeighted<BotProfileConfig>(config.profiles, random)
  const displayName = await drawFreeName(services, config.population.default_name_permille, random)
  const now = services.clock.now()

  const playerId = await services.db.transaction(async (tx) => {
    const [player] = await tx
      .insert(players)
      .values({ displayName, authType: 'local' })
      .returning({ id: players.id })
    await tx.insert(botPlayers).values({
      playerId: player.id,
      profileId: profile.id,
      chats: random() * 1000 < profile.chat_permille,
      nextSessionAt: now,
      nextSessionMinutes: drawInt(profile.session_minutes, random),
      createdAt: now,
    })
    return player.id
  })
  await createStationForPlayer(services, playerId)
  return { playerId, displayName, profileId: profile.id }
}

/**
 * Draws a name that no player has, in any case. A share of the bots keeps the default name of a new
 * guest, as many players do.
 */
async function drawFreeName(
  services: Pick<AppServices, 'db'>,
  defaultNamePermille: number,
  random: Random01,
): Promise<string> {
  const makeName =
    random() * 1000 < defaultNamePermille ? buildGuestDisplayName : () => generateBotName(random)
  for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt += 1) {
    const name = makeName()
    if (!(await isNameTaken(services.db, name))) {
      return name
    }
  }
  throw new Error(`no free name for a bot in ${MAX_NAME_ATTEMPTS} attempts`)
}

/**
 * Signs a bot in: takes its live session when one lasts until `validUntil`, and creates one
 * otherwise, so that a bot stays signed in for weeks like a browser does. There is no route for
 * this: only a process with the database and the cookie secret can do it.
 *
 * @param services App services.
 * @param playerId The bot.
 * @param validUntil How long the session must last.
 * @returns The `Cookie` header of its requests.
 */
export async function signInBot(
  services: AppServices,
  playerId: string,
  validUntil: Date,
): Promise<string> {
  const [live] = await services.db
    .select({ token: sessions.sessionToken })
    .from(sessions)
    .where(
      and(
        eq(sessions.playerId, playerId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, validUntil),
      ),
    )
    .orderBy(desc(sessions.expiresAt))
    .limit(1)
  const token = live?.token ?? (await createSessionForPlayer(services, playerId))
  const [cookie] = serializeSessionCookie(token, services.env).split(';', 1)
  return cookie
}
