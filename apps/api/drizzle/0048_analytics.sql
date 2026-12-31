CREATE TABLE "analytics_deleted_purchases" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "analytics_deleted_purchases_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"analytics_player_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"store" "shop_store" NOT NULL,
	"status" "purchase_status" NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"paid_on" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics_milestones" (
	"milestone" text PRIMARY KEY NOT NULL,
	"step" integer NOT NULL,
	"title" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics_player_days" (
	"analytics_player_id" uuid NOT NULL,
	"day" date NOT NULL,
	"net_worth" bigint NOT NULL,
	"credits" bigint NOT NULL,
	"building_levels" integer NOT NULL,
	CONSTRAINT "analytics_player_days_analytics_player_id_day_pk" PRIMARY KEY("analytics_player_id","day")
);
--> statement-breakpoint
CREATE TABLE "analytics_player_milestones" (
	"analytics_player_id" uuid NOT NULL,
	"milestone" text NOT NULL,
	"reached_at" timestamp with time zone NOT NULL,
	CONSTRAINT "analytics_player_milestones_analytics_player_id_milestone_pk" PRIMARY KEY("analytics_player_id","milestone")
);
--> statement-breakpoint
CREATE TABLE "analytics_players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"first_platform" text,
	"last_activity_at" timestamp with time zone,
	"registered_at" timestamp with time zone,
	"first_paid_at" timestamp with time zone,
	"first_subscribed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"milestones_read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "analytics_sessions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "analytics_sessions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"analytics_player_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_activity_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analytics_trades" (
	"trip_id" uuid NOT NULL,
	"resource_id" text NOT NULL,
	"analytics_player_id" uuid NOT NULL,
	"hub_id" text,
	"side" "trade_side" NOT NULL,
	"quantity" bigint NOT NULL,
	"total_credits" bigint NOT NULL,
	"traded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "analytics_trades_trip_id_resource_id_pk" PRIMARY KEY("trip_id","resource_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_players_player_unique_idx" ON "analytics_players" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "analytics_sessions_player_started_idx" ON "analytics_sessions" USING btree ("analytics_player_id","started_at");--> statement-breakpoint
CREATE INDEX "analytics_sessions_last_activity_idx" ON "analytics_sessions" USING btree ("last_activity_at");--> statement-breakpoint
CREATE INDEX "analytics_trades_traded_idx" ON "analytics_trades" USING btree ("traded_at");
--> statement-breakpoint
-- The views that the dashboards read (ADR-0021). They hold no name, email or player id of the game,
-- and every view of players tells the bots apart. Drizzle does not know them: a later change of a
-- view is hand-written SQL in a migration. Days are UTC days, and a day that is not over is left out
-- of the retention.
CREATE SCHEMA "analytics";
--> statement-breakpoint
CREATE VIEW "analytics"."players" AS
SELECT
	ap.id AS player,
	EXISTS (SELECT 1 FROM bot_players bot WHERE bot.player_id = ap.player_id) AS is_bot,
	ap.created_at,
	(ap.created_at AT TIME ZONE 'UTC')::date AS cohort_day,
	date_trunc('week', ap.created_at AT TIME ZONE 'UTC')::date AS cohort_week,
	coalesce(ap.first_platform, 'unknown') AS platform,
	coalesce(
		play.status,
		CASE WHEN ap.registered_at IS NULL THEN 'guest' ELSE 'registered' END
	) AS last_status,
	ap.registered_at,
	ap.first_paid_at,
	ap.first_subscribed_at,
	ap.last_activity_at,
	ap.deleted_at,
	coalesce(ap.last_activity_at, ap.created_at) < now() - interval '7 days' AS has_left,
	coalesce(play.sessions, 0) AS sessions,
	coalesce(play.play_minutes, 0) AS play_minutes,
	coalesce(play.days_played, 0) AS days_played,
	reached.step AS last_step,
	coalesce(reached.title, 'None') AS last_milestone
FROM analytics_players ap
LEFT JOIN LATERAL (
	SELECT
		count(*) AS sessions,
		round(sum(extract(epoch FROM s.last_activity_at - s.started_at)) / 60, 1) AS play_minutes,
		count(DISTINCT (s.started_at AT TIME ZONE 'UTC')::date) AS days_played,
		(array_agg(s.status ORDER BY s.last_activity_at DESC))[1] AS status
	FROM analytics_sessions s
	WHERE s.analytics_player_id = ap.id
) play ON true
LEFT JOIN LATERAL (
	SELECT m.step, m.title
	FROM analytics_player_milestones pm
	JOIN analytics_milestones m ON m.milestone = pm.milestone
	WHERE pm.analytics_player_id = ap.id
	ORDER BY m.step DESC
	LIMIT 1
) reached ON true;
--> statement-breakpoint
CREATE VIEW "analytics"."sessions" AS
SELECT
	s.id AS session,
	p.player,
	p.is_bot,
	p.cohort_week,
	s.platform,
	s.status,
	s.started_at,
	(s.started_at AT TIME ZONE 'UTC')::date AS day,
	s.last_activity_at AS ended_at,
	round(extract(epoch FROM s.last_activity_at - s.started_at) / 60, 1) AS minutes,
	(s.started_at AT TIME ZONE 'UTC')::date - p.cohort_day AS account_age_days,
	row_number() OVER (PARTITION BY s.analytics_player_id ORDER BY s.started_at, s.id) AS session_number
FROM analytics_sessions s
JOIN "analytics"."players" p ON p.player = s.analytics_player_id;
--> statement-breakpoint
CREATE VIEW "analytics"."player_days" AS
WITH played AS (
	SELECT
		s.analytics_player_id,
		day.day::date AS day,
		count(*) FILTER (WHERE (s.started_at AT TIME ZONE 'UTC')::date = day.day::date) AS sessions,
		round(sum(extract(epoch FROM
			least(s.last_activity_at AT TIME ZONE 'UTC', day.day + interval '1 day')
			- greatest(s.started_at AT TIME ZONE 'UTC', day.day)
		)) / 60, 1) AS play_minutes,
		(array_agg(s.platform ORDER BY s.last_activity_at DESC))[1] AS platform,
		(array_agg(s.status ORDER BY s.last_activity_at DESC))[1] AS status
	FROM analytics_sessions s
	CROSS JOIN LATERAL generate_series(
		date_trunc('day', s.started_at AT TIME ZONE 'UTC'),
		date_trunc('day', s.last_activity_at AT TIME ZONE 'UTC'),
		interval '1 day'
	) AS day(day)
	GROUP BY s.analytics_player_id, day.day
)
SELECT
	p.player,
	p.is_bot,
	p.cohort_day,
	p.cohort_week,
	played.day,
	played.day - p.cohort_day AS account_age_days,
	played.platform,
	played.status,
	played.sessions,
	played.play_minutes,
	progress.net_worth,
	progress.credits,
	progress.building_levels,
	(
		SELECT count(*) FROM analytics_player_milestones pm
		WHERE pm.analytics_player_id = p.player
			AND (pm.reached_at AT TIME ZONE 'UTC')::date <= played.day
	) AS milestones_reached
FROM played
JOIN "analytics"."players" p ON p.player = played.analytics_player_id
LEFT JOIN analytics_player_days progress
	ON progress.analytics_player_id = played.analytics_player_id AND progress.day = played.day;
--> statement-breakpoint
CREATE VIEW "analytics"."retention" AS
SELECT
	p.player,
	p.is_bot,
	p.cohort_day,
	p.cohort_week,
	p.platform,
	-- Before the day, not the latest: who registers later has come back, so they would raise the
	-- retention of the registered players and lower that of the guests.
	coalesce(play.status_before, 'guest') AS status,
	n.day_number,
	-- Sessions that start then: one that only runs past midnight is no return.
	coalesce(play.returned_on_day, false) AS returned_on_day,
	coalesce(play.returned_on_or_after, false) AS returned_on_or_after
FROM "analytics"."players" p
CROSS JOIN unnest(ARRAY[1, 2, 3, 4, 5, 6, 7, 14, 21, 30, 60, 90]) AS n(day_number)
LEFT JOIN LATERAL (
	SELECT
		(array_agg(s.status ORDER BY s.started_at DESC) FILTER (WHERE day.age < n.day_number))[1]
			AS status_before,
		bool_or(day.age = n.day_number) AS returned_on_day,
		bool_or(day.age >= n.day_number) AS returned_on_or_after
	FROM analytics_sessions s
	CROSS JOIN LATERAL (
		SELECT (s.started_at AT TIME ZONE 'UTC')::date - p.cohort_day AS age
	) day
	WHERE s.analytics_player_id = p.player
) play ON true
WHERE p.cohort_day + n.day_number < (now() AT TIME ZONE 'UTC')::date;
--> statement-breakpoint
CREATE VIEW "analytics"."milestones" AS
SELECT
	p.player,
	p.is_bot,
	p.cohort_day,
	p.cohort_week,
	p.platform,
	p.last_status,
	m.step,
	m.milestone,
	m.title,
	pm.reached_at IS NOT NULL AS reached,
	pm.reached_at,
	round(extract(epoch FROM pm.reached_at - p.created_at) / 60, 1) AS minutes_since_start,
	CASE WHEN pm.reached_at IS NOT NULL THEN (
		SELECT round(coalesce(sum(extract(epoch FROM
			least(s.last_activity_at, pm.reached_at) - s.started_at
		)), 0) / 60, 1)
		FROM analytics_sessions s
		WHERE s.analytics_player_id = p.player AND s.started_at < pm.reached_at
	) END AS play_minutes
FROM "analytics"."players" p
CROSS JOIN analytics_milestones m
LEFT JOIN analytics_player_milestones pm
	ON pm.analytics_player_id = p.player AND pm.milestone = m.milestone;
--> statement-breakpoint
CREATE VIEW "analytics"."trades" AS
SELECT
	t.trip_id AS trip,
	p.player,
	p.is_bot,
	p.cohort_week,
	coalesce(s.platform, p.platform) AS platform,
	coalesce(s.status, p.last_status) AS status,
	t.traded_at,
	(t.traded_at AT TIME ZONE 'UTC')::date AS day,
	(t.traded_at AT TIME ZONE 'UTC')::date - p.cohort_day AS account_age_days,
	t.side::text AS side,
	coalesce(t.hub_id, 'cycler') AS hub,
	t.resource_id AS resource,
	t.quantity,
	t.total_credits AS credits,
	round(t.total_credits::numeric / t.quantity, 2) AS credits_per_unit
FROM analytics_trades t
JOIN "analytics"."players" p ON p.player = t.analytics_player_id
LEFT JOIN LATERAL (
	SELECT s.platform, s.status FROM analytics_sessions s
	WHERE s.analytics_player_id = t.analytics_player_id AND s.started_at <= t.traded_at
	ORDER BY s.started_at DESC
	LIMIT 1
) s ON true;
--> statement-breakpoint
CREATE VIEW "analytics"."market_prices" AS
SELECT
	occurred_at,
	(occurred_at AT TIME ZONE 'UTC')::date AS day,
	hub_id AS hub,
	resource_id AS resource,
	kind::text AS kind,
	quantity,
	total_credits AS credits,
	stock_after AS stock,
	spot_price_after AS price
FROM hub_trades;
--> statement-breakpoint
CREATE VIEW "analytics"."contracts" AS
SELECT
	(w.opens_at AT TIME ZONE 'UTC')::date AS week,
	c.hub_id AS hub,
	c.resource_id AS resource,
	c.reward_per_unit,
	c.demand_units,
	c.committed_units,
	round(c.committed_units::numeric / nullif(c.demand_units, 0), 3) AS filled_share,
	c.filled_at,
	(SELECT count(*) FROM contract_contributions cc WHERE cc.contract_id = c.id) AS contributors
FROM contracts c
JOIN contract_weeks w ON w.id = c.contract_week_id;
--> statement-breakpoint
CREATE VIEW "analytics"."purchases" AS
WITH bought AS (
	SELECT ap.id AS analytics_player_id, pu.product_id, pu.store, pu.status, pu.amount_cents,
		pu.currency, pu.paid_at
	FROM purchases pu
	JOIN analytics_players ap ON ap.player_id = pu.player_id
	WHERE pu.status IN ('paid', 'refunded') AND NOT pu.is_test
	UNION ALL
	SELECT analytics_player_id, product_id, store, status, amount_cents, currency,
		paid_on::timestamp AT TIME ZONE 'UTC'
	FROM analytics_deleted_purchases
)
SELECT
	ap.id AS player,
	(ap.created_at AT TIME ZONE 'UTC')::date AS cohort_day,
	coalesce(ap.first_platform, 'unknown') AS platform,
	b.product_id AS product,
	b.store::text AS store,
	b.status::text AS status,
	round(b.amount_cents / 100.0, 2) AS amount,
	b.currency,
	(b.paid_at AT TIME ZONE 'UTC')::date AS day,
	(b.paid_at AT TIME ZONE 'UTC')::date - (ap.created_at AT TIME ZONE 'UTC')::date AS account_age_days
FROM bought b
JOIN analytics_players ap ON ap.id = b.analytics_player_id;
