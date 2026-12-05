import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import type {
  AlertSettings,
  BankrollConfig,
  BetRecord,
  BetSide,
  BetStatus,
  MarketCategory,
  ModelType,
  ParlayLeg,
  SelectionKey,
  SportId,
} from '../src/types/quant.ts';

const ALLOWED_SPORTS = new Set<SportId>(['soccer', 'nba', 'nhl', 'football']);
const ALLOWED_SIDES = new Set<BetSide>(['over', 'under']);
const ALLOWED_STATUSES = new Set<BetStatus>(['pending', 'won', 'lost', 'void']);
const ALLOWED_MODELS = new Set<ModelType>([
  'bivariate-poisson-xg-elo',
  'dixon-coles',
  'negative-binomial',
  'ml-gbdt',
  'ensemble',
]);
const ALLOWED_STRATEGIES = new Set<BankrollConfig['strategy']>([
  'kelly-quarter',
  'kelly-half',
  'kelly-full',
  'flat-percent',
  'flat-fixed',
]);
const ALLOWED_MARKET_TYPES = new Set<MarketCategory>([
  'totals',
  'btts',
  '1x2',
  'asian-handicap',
  'parlay',
]);
const ALLOWED_SELECTION_KEYS = new Set<SelectionKey>([
  'over',
  'under',
  'btts_yes',
  'btts_no',
  'home',
  'draw',
  'away',
  'ah_home',
  'ah_away',
  'parlay',
]);

let cachedClient: NeonQueryFunction<false, false> | null = null;
let cachedUrl: string | null = null;
let schemaReadyPromise: Promise<void> | null = null;

function getDatabaseUrl(): string | null {
  const url = (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
  return url.length > 0 ? url : null;
}

export function isNeonConfigured(): boolean {
  return getDatabaseUrl() !== null;
}

function getSqlClient(): NeonQueryFunction<false, false> | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (!cachedClient || cachedUrl !== url) {
    cachedClient = neon(url);
    cachedUrl = url;
    schemaReadyPromise = null;
  }
  return cachedClient;
}

export async function ensureNeonSchema(): Promise<NeonQueryFunction<false, false> | null> {
  const sql = getSqlClient();
  if (!sql) return null;

  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS pandabet_bets (
          id TEXT PRIMARY KEY,
          date TEXT NOT NULL,
          month_key TEXT NOT NULL,
          sport TEXT NOT NULL,
          league TEXT NOT NULL,
          match_id TEXT,
          match_label TEXT NOT NULL,
          side TEXT NOT NULL,
          line DOUBLE PRECISION NOT NULL,
          market_type TEXT,
          selection_key TEXT,
          market_label TEXT,
          final_score TEXT,
          bookmaker TEXT NOT NULL,
          odds DOUBLE PRECISION NOT NULL,
          closing_odds DOUBLE PRECISION NOT NULL,
          model_prob DOUBLE PRECISION NOT NULL,
          edge DOUBLE PRECISION NOT NULL,
          ev DOUBLE PRECISION NOT NULL,
          stake DOUBLE PRECISION NOT NULL,
          status TEXT NOT NULL,
          pnl DOUBLE PRECISION NOT NULL,
          model_used TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE INDEX IF NOT EXISTS idx_pandabet_bets_date
        ON pandabet_bets (date DESC)
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS pandabet_settings (
          workspace_key TEXT PRIMARY KEY,
          theme TEXT NOT NULL DEFAULT 'dark',
          active_model TEXT NOT NULL DEFAULT 'bivariate-poisson-xg-elo',
          bankroll_config JSONB NOT NULL,
          alert_settings JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS pandabet_parlay_legs (
          id TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS pandabet_team_logos (
          cache_key TEXT PRIMARY KEY,
          sport TEXT NOT NULL,
          team_name TEXT NOT NULL,
          logo_url TEXT NOT NULL,
          source TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  await schemaReadyPromise;
  return sql;
}

function cleanStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen) || fallback;
}

function cleanNum(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeBetRecord(raw: unknown): BetRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const id = cleanStr(r.id, 120);
  if (!id || !/^[a-zA-Z0-9._:-]+$/.test(id)) return null;

  const sport = ALLOWED_SPORTS.has(r.sport as SportId) ? (r.sport as SportId) : 'soccer';
  const side = ALLOWED_SIDES.has(r.side as BetSide) ? (r.side as BetSide) : 'over';
  const status = ALLOWED_STATUSES.has(r.status as BetStatus) ? (r.status as BetStatus) : 'pending';
  const modelUsed = ALLOWED_MODELS.has(r.modelUsed as ModelType)
    ? (r.modelUsed as ModelType)
    : 'bivariate-poisson-xg-elo';

  const marketType = ALLOWED_MARKET_TYPES.has(r.marketType as MarketCategory)
    ? (r.marketType as MarketCategory)
    : undefined;
  const selectionKey = ALLOWED_SELECTION_KEYS.has(r.selectionKey as SelectionKey)
    ? (r.selectionKey as SelectionKey)
    : undefined;

  const nowIso = new Date().toISOString();
  const date = cleanStr(r.date, 40, nowIso);
  const monthKey = /^\d{4}-\d{2}$/.test(String(r.monthKey ?? ''))
    ? String(r.monthKey)
    : date.slice(0, 7);

  const odds = cleanNum(r.odds, 1.9, 1.01, 1000);
  const closingOdds = cleanNum(r.closingOdds, odds, 1.01, 1000);

  return {
    id,
    date,
    monthKey,
    sport,
    league: cleanStr(r.league, 80, 'Liga'),
    matchId: r.matchId ? cleanStr(r.matchId, 120) : undefined,
    matchLabel: cleanStr(r.matchLabel, 180, 'Partido'),
    side,
    line: cleanNum(r.line, 2.5, -100, 500),
    marketType,
    selectionKey,
    marketLabel: r.marketLabel ? cleanStr(r.marketLabel, 240) : undefined,
    finalScore: r.finalScore ? cleanStr(r.finalScore, 40) : undefined,
    bookmaker: cleanStr(r.bookmaker, 60, 'Pinnacle'),
    odds,
    closingOdds,
    modelProb: cleanNum(r.modelProb, 0.5, 0, 1),
    edge: cleanNum(r.edge, 0, -1, 1),
    ev: cleanNum(r.ev, 0, -1, 10),
    stake: cleanNum(r.stake, 25, 0, 1_000_000),
    status,
    pnl: cleanNum(r.pnl, 0, -1_000_000, 10_000_000),
    modelUsed,
  };
}

export function sanitizeBankrollConfig(raw: unknown): BankrollConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const strategy = ALLOWED_STRATEGIES.has(r.strategy as BankrollConfig['strategy'])
    ? (r.strategy as BankrollConfig['strategy'])
    : 'kelly-quarter';
  const currency = r.currency === 'USD' ? 'USD' : 'EUR';
  return {
    initialBankroll: cleanNum(r.initialBankroll, 2500, 1, 100_000_000),
    strategy,
    flatPercent: cleanNum(r.flatPercent, 2, 0.1, 50),
    flatFixed: cleanNum(r.flatFixed, 50, 1, 1_000_000),
    maxStakePercent: cleanNum(r.maxStakePercent, 5, 0.25, 50),
    dailyStopLossPercent: cleanNum(r.dailyStopLossPercent, 10, 1, 100),
    minEvThreshold: cleanNum(r.minEvThreshold, 2, 0, 50),
    currency,
  };
}

export function sanitizeAlertSettings(raw: unknown): AlertSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const sportsRaw = (r.sports && typeof r.sports === 'object'
    ? r.sports
    : {}) as Record<string, unknown>;

  return {
    pushEnabled: Boolean(r.pushEnabled),
    soundEnabled: Boolean(r.soundEnabled),
    minEvPercent: cleanNum(r.minEvPercent, 4.5, 0, 50),
    minEdgePercent: cleanNum(r.minEdgePercent, 2.5, 0, 50),
    sports: {
      soccer: sportsRaw.soccer !== false,
      nba: sportsRaw.nba !== false,
      nhl: sportsRaw.nhl !== false,
      football: sportsRaw.football !== false,
    },
  };
}

export function sanitizeParlayLeg(raw: unknown): ParlayLeg | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = cleanStr(r.id, 140);
  const matchId = cleanStr(r.matchId, 120);
  if (!id || !matchId) return null;

  const sport = ALLOWED_SPORTS.has(r.sport as SportId) ? (r.sport as SportId) : 'soccer';
  const marketType =
    r.marketType === 'totals' ||
    r.marketType === 'btts' ||
    r.marketType === '1x2' ||
    r.marketType === 'asian-handicap'
      ? r.marketType
      : 'totals';
  const selectionKey =
    ALLOWED_SELECTION_KEYS.has(r.selectionKey as SelectionKey) && r.selectionKey !== 'parlay'
      ? (r.selectionKey as Exclude<SelectionKey, 'parlay'>)
      : 'over';
  const modelType = ALLOWED_MODELS.has(r.modelType as ModelType)
    ? (r.modelType as ModelType)
    : 'bivariate-poisson-xg-elo';

  const mlRaw = (r.mlFeatures && typeof r.mlFeatures === 'object'
    ? r.mlFeatures
    : {}) as Record<string, unknown>;

  return {
    id,
    matchId,
    sport,
    league: cleanStr(r.league, 80, 'Liga'),
    matchLabel: cleanStr(r.matchLabel, 180, 'Partido'),
    homeTeam: cleanStr(r.homeTeam, 80, 'Local'),
    awayTeam: cleanStr(r.awayTeam, 80, 'Visitante'),
    homeLogo: typeof r.homeLogo === 'string' && r.homeLogo.startsWith('https://') ? r.homeLogo.slice(0, 300) : undefined,
    awayLogo: typeof r.awayLogo === 'string' && r.awayLogo.startsWith('https://') ? r.awayLogo.slice(0, 300) : undefined,
    marketType,
    selectionKey,
    marketLabel: cleanStr(r.marketLabel, 160, 'Mercado'),
    line: cleanNum(r.line, 2.5, -100, 500),
    bookmaker: cleanStr(r.bookmaker, 60, 'Pinnacle'),
    odds: cleanNum(r.odds, 1.9, 1.01, 1000),
    modelProb: cleanNum(r.modelProb, 0.5, 0, 1),
    pushProb: cleanNum(r.pushProb, 0, 0, 1),
    ev: cleanNum(r.ev, 0, -1, 10),
    modelType,
    homeLambda: cleanNum(r.homeLambda, 1.4, 0.05, 250),
    awayLambda: cleanNum(r.awayLambda, 1.1, 0.05, 250),
    homeElo: cleanNum(r.homeElo, 1650, 800, 2600),
    awayElo: cleanNum(r.awayElo, 1650, 800, 2600),
    bivariateCov: cleanNum(r.bivariateCov, 0.14, 0, 20),
    rho: cleanNum(r.rho, -0.05, -0.5, 0.5),
    alpha: cleanNum(r.alpha, 0.14, 0, 2),
    mlFeatures: {
      paceIndex: cleanNum(mlRaw.paceIndex, 1, 0.7, 1.4),
      volatilityIndex: cleanNum(mlRaw.volatilityIndex, 0.18, 0.01, 0.8),
      shotQualityDiff: cleanNum(mlRaw.shotQualityDiff, 0, -0.5, 0.5),
      defensiveFragility: cleanNum(mlRaw.defensiveFragility, 1, 0.7, 1.4),
      restAdvantage: cleanNum(mlRaw.restAdvantage, 0, -5, 5),
    },
  };
}

interface BetRowDb {
  id: string;
  date: string;
  month_key: string;
  sport: string;
  league: string;
  match_id: string | null;
  match_label: string;
  side: string;
  line: number;
  market_type: string | null;
  selection_key: string | null;
  market_label: string | null;
  final_score: string | null;
  bookmaker: string;
  odds: number;
  closing_odds: number;
  model_prob: number;
  edge: number;
  ev: number;
  stake: number;
  status: string;
  pnl: number;
  model_used: string;
}

function rowToBetRecord(row: BetRowDb): BetRecord {
  return {
    id: row.id,
    date: row.date,
    monthKey: row.month_key,
    sport: (ALLOWED_SPORTS.has(row.sport as SportId) ? row.sport : 'soccer') as SportId,
    league: row.league,
    matchId: row.match_id ?? undefined,
    matchLabel: row.match_label,
    side: (ALLOWED_SIDES.has(row.side as BetSide) ? row.side : 'over') as BetSide,
    line: Number(row.line),
    marketType: row.market_type ? (row.market_type as MarketCategory) : undefined,
    selectionKey: row.selection_key ? (row.selection_key as SelectionKey) : undefined,
    marketLabel: row.market_label ?? undefined,
    finalScore: row.final_score ?? undefined,
    bookmaker: row.bookmaker,
    odds: Number(row.odds),
    closingOdds: Number(row.closing_odds),
    modelProb: Number(row.model_prob),
    edge: Number(row.edge),
    ev: Number(row.ev),
    stake: Number(row.stake),
    status: (ALLOWED_STATUSES.has(row.status as BetStatus) ? row.status : 'pending') as BetStatus,
    pnl: Number(row.pnl),
    modelUsed: (ALLOWED_MODELS.has(row.model_used as ModelType)
      ? row.model_used
      : 'bivariate-poisson-xg-elo') as ModelType,
  };
}

export interface NeonWorkspaceSnapshot {
  enabled: boolean;
  bets: BetRecord[];
  parlayLegs: ParlayLeg[];
  settings: {
    theme: 'dark' | 'light';
    activeModel: ModelType;
    bankrollConfig: BankrollConfig;
    alertSettings: AlertSettings;
  } | null;
}

export async function loadWorkspaceFromNeon(): Promise<NeonWorkspaceSnapshot> {
  const sql = await ensureNeonSchema();
  if (!sql) {
    return { enabled: false, bets: [], parlayLegs: [], settings: null };
  }

  const [betRows, settingsRows, parlayRows] = await Promise.all([
    sql`
      SELECT
        id, date, month_key, sport, league, match_id, match_label, side, line,
        market_type, selection_key, market_label, final_score, bookmaker,
        odds, closing_odds, model_prob, edge, ev, stake, status, pnl, model_used
      FROM pandabet_bets
      ORDER BY date DESC, created_at DESC
      LIMIT 1000
    `,
    sql`
      SELECT theme, active_model, bankroll_config, alert_settings
      FROM pandabet_settings
      WHERE workspace_key = 'default'
      LIMIT 1
    `,
    sql`
      SELECT payload
      FROM pandabet_parlay_legs
      ORDER BY created_at ASC
      LIMIT 10
    `,
  ]);

  const bets = (betRows as unknown as BetRowDb[]).map(rowToBetRecord);
  const parlayLegs = (parlayRows as unknown as Array<{ payload: ParlayLeg }>)
    .map((r) => sanitizeParlayLeg(r.payload))
    .filter((leg): leg is ParlayLeg => leg !== null);

  let settings: NeonWorkspaceSnapshot['settings'] = null;
  const sRow = settingsRows[0] as
    | {
        theme: string;
        active_model: string;
        bankroll_config: unknown;
        alert_settings: unknown;
      }
    | undefined;
  if (sRow) {
    const bankrollConfig = sanitizeBankrollConfig(sRow.bankroll_config);
    const alertSettings = sanitizeAlertSettings(sRow.alert_settings);
    if (bankrollConfig && alertSettings) {
      settings = {
        theme: sRow.theme === 'light' ? 'light' : 'dark',
        activeModel: ALLOWED_MODELS.has(sRow.active_model as ModelType)
          ? (sRow.active_model as ModelType)
          : 'bivariate-poisson-xg-elo',
        bankrollConfig,
        alertSettings,
      };
    }
  }

  return { enabled: true, bets, parlayLegs, settings };
}

export async function upsertBetInNeon(bet: BetRecord): Promise<boolean> {
  const sql = await ensureNeonSchema();
  if (!sql) return false;

  await sql`
    INSERT INTO pandabet_bets (
      id, date, month_key, sport, league, match_id, match_label, side, line,
      market_type, selection_key, market_label, final_score, bookmaker,
      odds, closing_odds, model_prob, edge, ev, stake, status, pnl, model_used
    ) VALUES (
      ${bet.id},
      ${bet.date},
      ${bet.monthKey},
      ${bet.sport},
      ${bet.league},
      ${bet.matchId ?? null},
      ${bet.matchLabel},
      ${bet.side},
      ${bet.line},
      ${bet.marketType ?? null},
      ${bet.selectionKey ?? null},
      ${bet.marketLabel ?? null},
      ${bet.finalScore ?? null},
      ${bet.bookmaker},
      ${bet.odds},
      ${bet.closingOdds},
      ${bet.modelProb},
      ${bet.edge},
      ${bet.ev},
      ${bet.stake},
      ${bet.status},
      ${bet.pnl},
      ${bet.modelUsed}
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      pnl = EXCLUDED.pnl,
      closing_odds = EXCLUDED.closing_odds,
      final_score = EXCLUDED.final_score
  `;

  return true;
}

export async function bootstrapWorkspaceInNeon(payload: {
  bets: BetRecord[];
  parlayLegs: ParlayLeg[];
  theme: 'dark' | 'light';
  activeModel: ModelType;
  bankrollConfig: BankrollConfig;
  alertSettings: AlertSettings;
}): Promise<boolean> {
  const sql = await ensureNeonSchema();
  if (!sql) return false;

  const existing = await sql`SELECT COUNT(*)::int AS count FROM pandabet_bets`;
  const existingCount = Number((existing[0] as { count?: number } | undefined)?.count ?? 0);

  if (existingCount === 0 && payload.bets.length > 0) {
    for (const bet of payload.bets.slice(0, 500)) {
      await upsertBetInNeon(bet);
    }
  }

  const existingSettings = await sql`
    SELECT workspace_key FROM pandabet_settings WHERE workspace_key = 'default' LIMIT 1
  `;
  if (existingSettings.length === 0) {
    await saveSettingsInNeon({
      theme: payload.theme,
      activeModel: payload.activeModel,
      bankrollConfig: payload.bankrollConfig,
      alertSettings: payload.alertSettings,
    });
  }

  const existingParlay = await sql`SELECT COUNT(*)::int AS count FROM pandabet_parlay_legs`;
  const parlayCount = Number((existingParlay[0] as { count?: number } | undefined)?.count ?? 0);
  if (parlayCount === 0 && payload.parlayLegs.length > 0) {
    await replaceParlayLegsInNeon(payload.parlayLegs);
  }

  return true;
}

export async function settleBetInNeon(
  betId: string,
  update: {
    status: Exclude<BetStatus, 'pending'>;
    pnl: number;
    closingOdds?: number;
    finalScore?: string;
  }
): Promise<boolean> {
  const sql = await ensureNeonSchema();
  if (!sql) return false;

  await sql`
    UPDATE pandabet_bets
    SET status = ${update.status},
        pnl = ${update.pnl},
        closing_odds = COALESCE(${update.closingOdds ?? null}, closing_odds),
        final_score = COALESCE(${update.finalScore ?? null}, final_score)
    WHERE id = ${betId}
  `;
  return true;
}

export async function deleteBetInNeon(betId: string): Promise<boolean> {
  const sql = await ensureNeonSchema();
  if (!sql) return false;

  await sql`DELETE FROM pandabet_bets WHERE id = ${betId}`;
  return true;
}

export async function saveSettingsInNeon(settings: {
  theme: 'dark' | 'light';
  activeModel: ModelType;
  bankrollConfig: BankrollConfig;
  alertSettings: AlertSettings;
}): Promise<boolean> {
  const sql = await ensureNeonSchema();
  if (!sql) return false;

  await sql`
    INSERT INTO pandabet_settings (
      workspace_key, theme, active_model, bankroll_config, alert_settings, updated_at
    ) VALUES (
      'default',
      ${settings.theme},
      ${settings.activeModel},
      ${JSON.stringify(settings.bankrollConfig)}::jsonb,
      ${JSON.stringify(settings.alertSettings)}::jsonb,
      NOW()
    )
    ON CONFLICT (workspace_key) DO UPDATE SET
      theme = EXCLUDED.theme,
      active_model = EXCLUDED.active_model,
      bankroll_config = EXCLUDED.bankroll_config,
      alert_settings = EXCLUDED.alert_settings,
      updated_at = NOW()
  `;

  return true;
}

export async function replaceParlayLegsInNeon(legs: ParlayLeg[]): Promise<boolean> {
  const sql = await ensureNeonSchema();
  if (!sql) return false;

  await sql`DELETE FROM pandabet_parlay_legs`;
  for (const leg of legs.slice(0, 10)) {
    await sql`
      INSERT INTO pandabet_parlay_legs (id, payload)
      VALUES (${leg.id}, ${JSON.stringify(leg)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload
    `;
  }

  return true;
}

export async function loadCachedTeamLogosFromNeon(): Promise<
  Array<{ cacheKey: string; sport: SportId; teamName: string; logoUrl: string }>
> {
  const sql = await ensureNeonSchema();
  if (!sql) return [];

  const rows = (await sql`
    SELECT cache_key, sport, team_name, logo_url
    FROM pandabet_team_logos
    ORDER BY updated_at DESC
    LIMIT 2000
  `) as Array<{
    cache_key: string;
    sport: string;
    team_name: string;
    logo_url: string;
  }>;

  const out: Array<{ cacheKey: string; sport: SportId; teamName: string; logoUrl: string }> = [];
  for (const row of rows) {
    if (!row.cache_key || !row.team_name || !row.logo_url?.startsWith('https://')) continue;
    const sport = ALLOWED_SPORTS.has(row.sport as SportId) ? (row.sport as SportId) : null;
    if (!sport) continue;
    out.push({
      cacheKey: row.cache_key,
      sport,
      teamName: row.team_name,
      logoUrl: row.logo_url,
    });
  }
  return out;
}

export async function upsertTeamLogoInNeon(
  cacheKey: string,
  sport: SportId,
  teamName: string,
  logoUrl: string,
  source: string
): Promise<boolean> {
  if (!cacheKey || !teamName || !logoUrl.startsWith('https://')) return false;
  if (!ALLOWED_SPORTS.has(sport)) return false;

  const sql = await ensureNeonSchema();
  if (!sql) return false;

  await sql`
    INSERT INTO pandabet_team_logos (cache_key, sport, team_name, logo_url, source, updated_at)
    VALUES (
      ${cacheKey.slice(0, 180)},
      ${sport},
      ${teamName.slice(0, 180)},
      ${logoUrl.slice(0, 500)},
      ${source.slice(0, 40)},
      NOW()
    )
    ON CONFLICT (cache_key) DO UPDATE SET
      logo_url = EXCLUDED.logo_url,
      source = EXCLUDED.source,
      updated_at = NOW()
  `;
  return true;
}
