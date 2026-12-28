import type { Random01 } from '@beltwork/bots'
import type { BotProfileConfig, BotsConfig } from '@beltwork/game-config'
import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import { botPlayers, players, sessions } from '../db/schema.js'
import { buildGuestDisplayName } from '../services/auth.service.js'
import { createSessionForPlayer } from '../services/session.service.js'
import { createStationForPlayer } from '../services/station.service.js'
import type { AppServices } from '../types/api.js'
import { randomCommanderPortrait } from '../utils/commander-portrait.js'
import { serializeSessionCookie } from '../utils/cookies.js'
import { generateBotName } from './bot-names.js'
import { isNameTaken } from './bot-store.js'
import { drawInt, drawWeighted } from './random.js'

/** Far more than a world of any size needs. */
const MAX_NAME_ATTEMPTS = 100

type CreatedBot = {
  readonly playerId: string
  readonly displayName: string
  readonly profileId: string
}

/**
 * Creates a bot like any new player, with a row in `bot_players`. It has no email, password or
 * Google identity, so no sign-in route leads to it. The player and the bot row are written in one
 * transaction, so that no bot counts as real. A crash before the station follows is repaired later
 * (`repairBots`).
 */
export async function createBot(
  services: AppServices,
  config: Pick<BotsConfig, 'population' | 'profiles'>,
  random: Random01,
): Promise<CreatedBot> {
  const profile = drawWeighted<BotProfileConfig>(config.profiles, random)
  const displayName = await drawFreeName(services, config.population.default_name_permille, random)
  const now = services.clock.now()
  const chats = random() * 1000 < profile.chat_permille
  const nextSessionMinutes = drawInt(profile.session_minutes, random)
  const portrait = randomCommanderPortrait(random)

  const playerId = await services.db.transaction(async (tx) => {
    const [player] = await tx
      .insert(players)
      .values({ displayName, authType: 'local', portrait })
      .returning({ id: players.id })
    await tx.insert(botPlayers).values({
      playerId: player.id,
      profileId: profile.id,
      chats,
      nextSessionAt: now,
      nextSessionMinutes,
      createdAt: now,
    })
    return player.id
  })
  await createStationForPlayer(services, playerId)
  return { playerId, displayName, profileId: profile.id }
}

/** Free in any case. A share of the bots keeps the default name of a new guest. */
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
 * Reuses the session that lasts until `validUntil`, so that a bot stays signed in for weeks like a
 * browser does.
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
