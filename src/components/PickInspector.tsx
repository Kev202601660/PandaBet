import { Check, Layers, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getChartTheme } from '../lib/chartTheme.ts';
import {
  computeAlternativeTotals,
  computeDerivedMarkets,
  evaluateMarketLine,
  getLiveTotalsOutcome,
} from '../lib/dixonColes.ts';
import { formatTime24h } from '../lib/timezone.ts';
import { MODEL_META, SPORT_META } from '../types/quant.ts';
import type {
  BankrollConfig,
  BetSide,
  DerivedSoccerOption,
  EvaluatedPick,
  FormResult,
  LiveMatch,
  ModelType,
  ParlayLeg,
} from '../types/quant.ts';
import { TeamCrest } from './TeamCrest.tsx';

const FORM_BADGE_STYLES: Record<FormResult, { className: string; title: string }> = {
  G: {
    className:
      'bg-[#ABF43F]/30 text-slate-950 border border-[#ABF43F]/75 dark:bg-[#ABF43F]/20 dark:text-[#ABF43F] dark:border-[#ABF43F]/40',
    title: 'Victoria (Ganado)',
  },
  P: {
    className:
      'bg-[#FF3B4B]/18 text-[#FF3B4B] border border-[#FF3B4B]/45 dark:bg-[#FF3B4B]/20 dark:text-[#FF3B4B] dark:border-[#FF3B4B]/40',
    title: 'Derrota (Perdido)',
  },
  E: {
    className:
      'bg-[#3FF4E5]/28 text-slate-950 border border-[#3FF4E5]/75 dark:bg-[#3FF4E5]/20 dark:text-[#3FF4E5] dark:border-[#3FF4E5]/40',
    title: 'Empate',
  },
};

interface PickInspectorProps {
  pick: EvaluatedPick | null;
  theme: 'dark' | 'light';
  activeModel: ModelType;
  currentBankroll: number;
  bankrollConfig: BankrollConfig;
  currencySymbol: string;
  timeZone: string;
  tzLabel: string;
  parlayLegIds: Set<string>;
  onClose: () => void;
  onPlaceBet: (pick: EvaluatedPick, customStake: number) => void;
  onPlaceDerivedBet: (
    match: LiveMatch,
    option: DerivedSoccerOption,
    modelType: ModelType,
    customStake?: number
  ) => void;
  onToggleParlayLeg: (leg: ParlayLeg) => void;
}

export const PickInspector: React.FC<PickInspectorProps> = ({
  pick,
  theme,
  activeModel,
  currentBankroll,
  bankrollConfig,
  currencySymbol,
  timeZone,
  tzLabel,
  parlayLegIds,
  onClose,
  onPlaceBet,
  onPlaceDerivedBet,
  onToggleParlayLeg,
}) => {
  const [selectedSide, setSelectedSide] = useState<BetSide>('over');
  const [selectedModel, setSelectedModel] = useState<ModelType>(activeModel);
  const [adjHomeLambda, setAdjHomeLambda] = useState<number>(1.5);
  const [adjAwayLambda, setAdjAwayLambda] = useState<number>(1.2);
  const [adjHomeElo, setAdjHomeElo] = useState<number>(1820);
  const [adjAwayElo, setAdjAwayElo] = useState<number>(1760);
  const [adjCov, setAdjCov] = useState<number>(0.15);
  const [adjRho, setAdjRho] = useState<number>(-0.068);
  const [adjAlpha, setAdjAlpha] = useState<number>(0.15);
  const [stakeInput, setStakeInput] = useState<string>('');
  const [showStressTest, setShowStressTest] = useState<boolean>(false);
  const [justPlaced, setJustPlaced] = useState<boolean>(false);
  const [soccerMarketTab, setSoccerMarketTab] = useState<'1x2' | 'btts' | 'asian-handicap'>('1x2');
  const [placedDerivedId, setPlacedDerivedId] = useState<string | null>(null);

  const chartTheme = useMemo(() => getChartTheme(theme), [theme]);

  useEffect(() => {
    if (!pick) return;
    setSelectedSide(pick.side);
    setSelectedModel(activeModel);
    setAdjHomeLambda(pick.match.homeLambda);
    setAdjAwayLambda(pick.match.awayLambda);
    setAdjHomeElo(pick.match.homeElo);
    setAdjAwayElo(pick.match.awayElo);
    setAdjCov(pick.match.bivariateCov);
    setAdjRho(pick.match.rho);
    setAdjAlpha(pick.match.alpha);
    setStakeInput(pick.recommendedStake > 0 ? pick.recommendedStake.toFixed(2) : '25.00');
    setJustPlaced(false);
    setPlacedDerivedId(null);
    if (pick.match.sport !== 'soccer') {
      setSoccerMarketTab((prev) => (prev === 'btts' ? '1x2' : prev));
    }
  }, [pick, activeModel]);

  const adjustedMatch = useMemo<LiveMatch | null>(() => {
    if (!pick) return null;
    return {
      ...pick.match,
      homeLambda: adjHomeLambda,
      awayLambda: adjAwayLambda,
      homeElo: adjHomeElo,
      awayElo: adjAwayElo,
      bivariateCov: adjCov,
      rho: adjRho,
      alpha: adjAlpha,
    };
  }, [pick, adjHomeLambda, adjAwayLambda, adjHomeElo, adjAwayElo, adjCov, adjRho, adjAlpha]);

  const evaluated = useMemo(() => {
    if (!pick || !adjustedMatch) return null;
    const [overP, underP] = evaluateMarketLine(
      adjustedMatch,
      pick.marketLine,
      selectedModel,
      currentBankroll,
      bankrollConfig
    );
    return selectedSide === 'over' ? overP : underP;
  }, [pick, adjustedMatch, selectedModel, selectedSide, currentBankroll, bankrollConfig]);

  const derivedMarkets = useMemo(() => {
    if (!adjustedMatch) return null;
    return computeDerivedMarkets(adjustedMatch, selectedModel, currentBankroll, bankrollConfig);
  }, [adjustedMatch, selectedModel, currentBankroll, bankrollConfig]);

  const altTotals = useMemo(() => {
    if (!adjustedMatch) return null;
    return computeAlternativeTotals(adjustedMatch, selectedModel);
  }, [adjustedMatch, selectedModel]);

  useEffect(() => {
    if (evaluated && evaluated.recommendedStake > 0) {
      setStakeInput(evaluated.recommendedStake.toFixed(2));
    }
  }, [evaluated?.recommendedStake, selectedSide, selectedModel]);

  if (!pick || !evaluated || !adjustedMatch) return null;

  const sportInfo = SPORT_META[pick.match.sport];
  const sideText =
    selectedSide === 'over'
      ? `Más de ${pick.marketLine.line}`
      : `Menos de ${pick.marketLine.line}`;
  const isPositiveEv = evaluated.ev > 0;
  const liveOutcome = evaluated.liveOutcome;
  const overLiveOutcome = getLiveTotalsOutcome(pick.match, 'over', pick.marketLine.line);
  const underLiveOutcome = getLiveTotalsOutcome(pick.match, 'under', pick.marketLine.line);
  const liveTotal =
    pick.match.status === 'live' && pick.match.liveScore
      ? pick.match.liveScore.home + pick.match.liveScore.away
      : null;
  const maxCellProb = Math.max(...evaluated.scoreMatrix.map((c) => c.probability), 0.01);

  const homeAxis = Array.from(new Set(evaluated.scoreMatrix.map((c) => c.homeGoals))).sort(
    (a, b) => a - b
  );
  const awayAxis = Array.from(new Set(evaluated.scoreMatrix.map((c) => c.awayGoals))).sort(
    (a, b) => a - b
  );
  const cellLookup = new Map<string, number>();
  for (const c of evaluated.scoreMatrix) {
    cellLookup.set(`${c.homeGoals}-${c.awayGoals}`, c.probability);
  }

  const kickoffLabel = `${formatTime24h(pick.match.kickoffTime, timeZone)} ${tzLabel}`;

  const handleConfirmBet = () => {
    const parsedStake = Math.max(1, Number(stakeInput) || evaluated.recommendedStake || 25);
    onPlaceBet(evaluated, Math.round(parsedStake * 100) / 100);
    setJustPlaced(true);
    setTimeout(() => setJustPlaced(false), 2200);
  };

  const resetAdjustments = () => {
    setAdjHomeLambda(pick.match.homeLambda);
    setAdjAwayLambda(pick.match.awayLambda);
    setAdjHomeElo(pick.match.homeElo);
    setAdjAwayElo(pick.match.awayElo);
    setAdjCov(pick.match.bivariateCov);
    setAdjRho(pick.match.rho);
    setAdjAlpha(pick.match.alpha);
  };

  const isModified =
    Math.abs(adjHomeLambda - pick.match.homeLambda) > 0.001 ||
    Math.abs(adjAwayLambda - pick.match.awayLambda) > 0.001 ||
    adjHomeElo !== pick.match.homeElo ||
    adjAwayElo !== pick.match.awayElo ||
    Math.abs(adjCov - pick.match.bivariateCov) > 0.001 ||
    Math.abs(adjRho - pick.match.rho) > 0.001 ||
    Math.abs(adjAlpha - pick.match.alpha) > 0.001;

  const isHighScoring = pick.match.sport === 'nba' || pick.match.sport === 'football';
  const lambdaMin = pick.match.sport === 'nba' ? 85 : pick.match.sport === 'football' ? 10 : 0.3;
  const lambdaMax = pick.match.sport === 'nba' ? 138 : pick.match.sport === 'football' ? 42 : 6;
  const lambdaStep = isHighScoring ? 0.5 : 0.05;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-950/35 dark:bg-black/65 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        aria-label="Inspector cuantitativo de apuesta"
        className="relative z-10 w-full max-w-[630px] h-full glass-surface border-l border-slate-900/[0.08] dark:border-white/[0.1] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-900/[0.08] dark:border-white/[0.08] shrink-0">
          <div className="min-w-0">
            <div className="flex items-center flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{sportInfo.name}</span>
              <span aria-hidden="true">·</span>
              <span>{pick.match.league}</span>
              <span aria-hidden="true">·</span>
              <span>{pick.marketLine.bookmaker}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {pick.match.status === 'live' ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#FF3B4B]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#FF3B4B]" />
                    En vivo {pick.match.liveClock ?? ''}
                    {pick.match.liveScore
                      ? ` · ${pick.match.liveScore.home} - ${pick.match.liveScore.away}`
                      : ''}
                  </span>
                ) : (
                  kickoffLabel
                )}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2.5 min-w-0">
              <div className="flex items-center gap-1.5 shrink-0">
                <TeamCrest
                  teamName={pick.match.homeTeam}
                  sport={pick.match.sport}
                  logoUrl={pick.match.homeLogo}
                  abbr={pick.match.homeAbbr}
                  primaryColor={pick.match.homeColor}
                  size="sm"
                />
                <TeamCrest
                  teamName={pick.match.awayTeam}
                  sport={pick.match.sport}
                  logoUrl={pick.match.awayLogo}
                  abbr={pick.match.awayAbbr}
                  primaryColor={pick.match.awayColor}
                  size="sm"
                />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50 truncate">
                {pick.match.homeTeam} vs {pick.match.awayTeam}
              </h2>
            </div>
            <p className="mt-1 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Elo {adjHomeElo} vs {adjAwayElo} (Δ {adjHomeElo - adjAwayElo >= 0 ? '+' : ''}
              {adjHomeElo - adjAwayElo}) · {sportInfo.rateLabel} {adjHomeLambda.toFixed(isHighScoring ? 1 : 2)} /{' '}
              {adjAwayLambda.toFixed(isHighScoring ? 1 : 2)} · λ₃ {adjCov.toFixed(2)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar inspector"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.08] transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-7 py-6 space-y-6">
          {/* Side & Model Switchers */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-white/[0.05] dark:border dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => setSelectedSide('over')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  selectedSide === 'over'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#ABF43F] dark:text-[#090909]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Más de {pick.marketLine.line} ({pick.marketLine.overOdds.toFixed(2)})
                {overLiveOutcome === 'won' ? ' ✓' : overLiveOutcome === 'lost' ? ' ✕' : ''}
              </button>
              <button
                type="button"
                onClick={() => setSelectedSide('under')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  selectedSide === 'under'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#ABF43F] dark:text-[#090909]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Menos de {pick.marketLine.line} ({pick.marketLine.underOdds.toFixed(2)})
                {underLiveOutcome === 'won' ? ' ✓' : underLiveOutcome === 'lost' ? ' ✕' : ''}
              </button>
            </div>

            <select
              aria-label="Modelo activo"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value as ModelType)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#ABF43F]"
            >
              {(Object.keys(MODEL_META) as ModelType[]).map((mKey) => (
                <option key={mKey} value={mKey}>
                  {MODEL_META[mKey].name}
                </option>
              ))}
            </select>
          </div>

          {/* Live Irreversible Outcome Banner */}
          {liveOutcome && pick.match.liveScore && liveTotal !== null && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 flex items-start gap-3 ${
                liveOutcome === 'won'
                  ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-900 dark:bg-[#ABF43F]/12 dark:border-[#ABF43F]/40 dark:text-[#ABF43F]'
                  : 'bg-[#FF3B4B]/12 border-[#FF3B4B]/40 text-[#FF3B4B]'
              }`}
            >
              <div
                className={`mt-0.5 h-5 w-5 rounded-full flex items-center justify-center shrink-0 ${
                  liveOutcome === 'won'
                    ? 'bg-emerald-500/20 dark:bg-[#ABF43F]/20'
                    : 'bg-[#FF3B4B]/20'
                }`}
              >
                {liveOutcome === 'won' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <X className="h-3.5 w-3.5" />
                )}
              </div>
              <div className="text-xs leading-relaxed">
                <p className="font-bold">
                  {liveOutcome === 'won'
                    ? `Pronóstico ganado en vivo (${sideText})`
                    : `Pronóstico perdido en vivo (${sideText})`}
                </p>
                <p className="mt-0.5 opacity-90">
                  {liveOutcome === 'won'
                    ? `El marcador actual (${pick.match.liveScore.home} - ${pick.match.liveScore.away}, total ${liveTotal}) ya superó la línea de ${pick.marketLine.line}.`
                    : `El marcador actual (${pick.match.liveScore.home} - ${pick.match.liveScore.away}, total ${liveTotal}) ya superó la línea de ${pick.marketLine.line} y ${sideText} ya no puede cumplirse.`}
                </p>
              </div>
            </div>
          )}

          {/* Last 5 Matches Form Streak (Racha de los últimos 5 partidos) */}
          <div className="glass-card rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Racha de los últimos 5 partidos
              </h3>
              <span className="text-[10px] text-slate-400 dark:text-slate-500">
                Antiguo → Reciente
              </span>
            </div>

            <div className="space-y-2.5">
              {(
                [
                  {
                    role: 'Local',
                    name: pick.match.homeTeam,
                    logo: pick.match.homeLogo,
                    abbr: pick.match.homeAbbr,
                    color: pick.match.homeColor,
                    form:
                      pick.match.homeForm && pick.match.homeForm.length > 0
                        ? pick.match.homeForm
                        : null,
                    recentAvg: pick.match.homeRecentAvg ?? null,
                  },
                  {
                    role: 'Visitante',
                    name: pick.match.awayTeam,
                    logo: pick.match.awayLogo,
                    abbr: pick.match.awayAbbr,
                    color: pick.match.awayColor,
                    form:
                      pick.match.awayForm && pick.match.awayForm.length > 0
                        ? pick.match.awayForm
                        : null,
                    recentAvg: pick.match.awayRecentAvg ?? null,
                  },
                ] as const
              ).map((team) => (
                <div
                  key={team.role}
                  className="flex items-center justify-between gap-3 py-1.5 border-t border-slate-200/80 dark:border-white/[0.06] first:border-t-0 first:pt-0"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <TeamCrest
                      teamName={team.name}
                      sport={pick.match.sport}
                      logoUrl={team.logo}
                      abbr={team.abbr}
                      primaryColor={team.color}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {team.name}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {team.role}
                        {team.recentAvg && (
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {' '}
                            · Prom. {team.recentAvg.scored.toFixed(isHighScoring ? 1 : 2)} /{' '}
                            {team.recentAvg.conceded.toFixed(isHighScoring ? 1 : 2)}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-1.5 shrink-0"
                    aria-label={`Últimos 5 partidos de ${team.name}`}
                  >
                    {team.form ? (
                      team.form.slice(-5).map((res, idx) => {
                        const badge = FORM_BADGE_STYLES[res];
                        return (
                          <span
                            key={`${team.role}-${idx}`}
                            title={badge.title}
                            className={`h-7 w-7 rounded-md font-mono text-xs font-bold flex items-center justify-center ${badge.className}`}
                          >
                            {res}
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        Sin datos recientes
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Primary Quantitative Metrics Strip — 4 Glassmorphism + Hover Scale Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-1 overflow-visible">
            <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Valor Esperado</p>
              <p
                className={`mt-1 font-mono tabular-nums text-lg font-semibold ${
                  evaluated.ev >= 0.025
                    ? 'text-slate-900 dark:text-[#ABF43F]'
                    : evaluated.ev > 0
                      ? 'text-slate-800 dark:text-[#3FF4E5]'
                      : 'text-[#FF3B4B]'
                }`}
              >
                {evaluated.ev >= 0 ? '+' : ''}
                {(evaluated.ev * 100).toFixed(2)}%
              </p>
            </div>
            <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Ventaja (Edge)</p>
              <p
                className={`mt-1 font-mono tabular-nums text-lg font-semibold ${
                  evaluated.edge >= 0
                    ? 'text-slate-900 dark:text-[#ABF43F]'
                    : 'text-[#FF3B4B]'
                }`}
              >
                {evaluated.edge >= 0 ? '+' : ''}
                {(evaluated.edge * 100).toFixed(2)} pp
              </p>
            </div>
            <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Cuota / Justa</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-50">
                {evaluated.odds.toFixed(2)}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                  / {evaluated.fairOdds.toFixed(2)}
                </span>
              </p>
            </div>
            <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Consenso</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-50">
                <span
                  className={
                    evaluated.consensusCount === 4
                      ? 'text-emerald-600 dark:text-[#ABF43F]'
                      : undefined
                  }
                >
                  {evaluated.consensusCount}/4
                </span>{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">+EV</span>
              </p>
            </div>
          </div>

          {/* Derived Markets: 1X2/Moneyline, BTTS (Soccer), Handicap/Spread/Puck Line */}
          {derivedMarkets && (
            <div className="glass-card rounded-xl p-4 space-y-3">
              {(() => {
                const isSoccer = adjustedMatch.sport === 'soccer';
                const effectiveTab: '1x2' | 'btts' | 'asian-handicap' =
                  !isSoccer && soccerMarketTab === 'btts' ? '1x2' : soccerMarketTab;
                const activeOptions =
                  effectiveTab === '1x2'
                    ? derivedMarkets.moneyline
                    : effectiveTab === 'btts' && derivedMarkets.btts
                      ? derivedMarkets.btts
                      : derivedMarkets.handicap.options;
                const hasReal = activeOptions.some((o) => o.isRealOdds);
                const topProb = Math.max(...activeOptions.map((o) => o.modelProb));
                const derivedTabs: Array<{ id: '1x2' | 'btts' | 'asian-handicap'; label: string }> =
                  isSoccer
                    ? [
                        { id: '1x2', label: '1X2' },
                        { id: 'btts', label: 'Ambos Marcan' },
                        { id: 'asian-handicap', label: 'Hándicap Asiático' },
                      ]
                    : [
                        { id: '1x2', label: 'Moneyline' },
                        { id: 'asian-handicap', label: derivedMarkets.handicap.label },
                      ];
                const derivedTitle = isSoccer
                  ? 'Mercados de Fútbol Derivados (Matriz Bivariada)'
                  : adjustedMatch.sport === 'nhl'
                    ? 'Mercados de NHL Derivados (Matriz Bivariada)'
                    : `Mercados de ${sportInfo.name} Derivados (Ganador y Spread)`;

                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {derivedTitle}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Calculados en tiempo real con {MODEL_META[selectedModel].shortName}
                          {hasReal
                            ? ` · Cuotas reales ${activeOptions[0]?.bookmaker ?? 'DraftKings'}`
                            : ' · Referencia de modelo'}
                        </p>
                      </div>

                      <div className="inline-flex p-0.5 rounded-lg bg-slate-900/[0.06] dark:bg-white/[0.05] border border-slate-900/[0.08] dark:border-white/[0.08]">
                        {derivedTabs.map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setSoccerMarketTab(tab.id)}
                            className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                              effectiveTab === tab.id
                                ? 'bg-slate-900 text-white dark:bg-[#ABF43F] dark:text-[#090909]'
                                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div
                      className={`grid gap-2.5 ${
                        activeOptions.length === 3
                          ? 'grid-cols-1 sm:grid-cols-3'
                          : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {activeOptions.map((opt) => {
                        const inParlay = parlayLegIds.has(opt.optionId);
                        const isPlaced = placedDerivedId === opt.optionId;
                        const isThreeWay = activeOptions.length === 3;
                        const actionableMinProb = isThreeWay ? 0.38 : 0.45;
                        const underdogMinProb = isThreeWay ? 0.28 : 0.30;
                        const isActionablePick =
                          !opt.liveOutcome && opt.ev >= 0.02 && opt.modelProb >= actionableMinProb;
                        const isUnderdogValue =
                          !opt.liveOutcome &&
                          opt.ev >= 0.02 &&
                          opt.modelProb >= underdogMinProb &&
                          opt.modelProb < actionableMinProb;
                        const isLongshotValue =
                          !opt.liveOutcome && opt.ev > 0 && opt.modelProb < underdogMinProb;
                        const favoriteThreshold = isThreeWay ? 0.48 : 0.55;
                        const isClearFavorite =
                          effectiveTab === '1x2' &&
                          opt.modelProb === topProb &&
                          opt.modelProb >= favoriteThreshold;

                        return (
                          <div
                            key={opt.optionId}
                            className={`rounded-lg border bg-white/55 dark:bg-white/[0.03] p-3 flex flex-col justify-between gap-2.5 ${
                              opt.liveOutcome === 'won'
                                ? 'border-emerald-500/45 dark:border-[#ABF43F]/45'
                                : opt.liveOutcome === 'lost'
                                  ? 'border-[#FF3B4B]/45'
                                  : isActionablePick
                                    ? 'border-emerald-500/40 dark:border-[#ABF43F]/40'
                                    : 'border-slate-900/[0.08] dark:border-white/[0.08]'
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {opt.shortLabel}
                                </span>
                                {opt.liveOutcome === 'won' ? (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-700 dark:bg-[#ABF43F]/20 dark:text-[#ABF43F]">
                                    <Check className="h-2.5 w-2.5" />
                                    Ganado
                                  </span>
                                ) : opt.liveOutcome === 'lost' ? (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-[#FF3B4B]/15 text-[#FF3B4B]">
                                    <X className="h-2.5 w-2.5" />
                                    Perdido
                                  </span>
                                ) : (
                                  <span className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-slate-50">
                                    {opt.odds.toFixed(2)}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                <span>Mod {(opt.modelProb * 100).toFixed(1)}%</span>
                                <span>Justa {opt.fairOdds.toFixed(2)}</span>
                              </div>
                              <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums">
                                <span className="text-slate-500 dark:text-slate-400">EV</span>
                                <span
                                  className={`font-semibold ${
                                    isActionablePick
                                      ? 'text-emerald-700 dark:text-[#ABF43F]'
                                      : isUnderdogValue || isLongshotValue
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : opt.ev > 0
                                          ? 'text-slate-800 dark:text-[#3FF4E5]'
                                          : 'text-[#FF3B4B]'
                                  }`}
                                >
                                  {opt.ev >= 0 ? '+' : ''}
                                  {(opt.ev * 100).toFixed(2)}%
                                </span>
                              </div>
                              {(isActionablePick ||
                                isUnderdogValue ||
                                isLongshotValue ||
                                isClearFavorite) && (
                                <p
                                  className={`mt-1 text-[10px] font-medium ${
                                    isActionablePick
                                      ? 'text-emerald-700 dark:text-[#ABF43F]'
                                      : isUnderdogValue || isLongshotValue
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {isActionablePick
                                    ? 'Pick recomendado (+EV)'
                                    : isUnderdogValue
                                      ? 'Valor en underdog (riesgo alto)'
                                      : isLongshotValue
                                        ? 'Solo cuota alta · Baja prob.'
                                        : 'Favorito del modelo'}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 pt-1 border-t border-slate-900/[0.06] dark:border-white/[0.06]">
                              {opt.liveOutcome ? (
                                <div
                                  className={`w-full py-1.5 text-center text-[11px] font-semibold rounded-md ${
                                    opt.liveOutcome === 'won'
                                      ? 'bg-emerald-500/12 text-emerald-700 dark:bg-[#ABF43F]/15 dark:text-[#ABF43F]'
                                      : 'bg-[#FF3B4B]/12 text-[#FF3B4B]'
                                  }`}
                                >
                                  {opt.liveOutcome === 'won'
                                    ? 'Condición cumplida en vivo'
                                    : 'Condición perdida en vivo'}
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onToggleParlayLeg({
                                        id: opt.optionId,
                                        matchId: adjustedMatch.id,
                                        sport: adjustedMatch.sport,
                                        league: adjustedMatch.league,
                                        matchLabel: `${adjustedMatch.homeTeam} vs ${adjustedMatch.awayTeam}`,
                                        homeTeam: adjustedMatch.homeTeam,
                                        awayTeam: adjustedMatch.awayTeam,
                                        homeLogo: adjustedMatch.homeLogo,
                                        awayLogo: adjustedMatch.awayLogo,
                                        marketType: opt.marketType,
                                        selectionKey: opt.selectionKey,
                                        marketLabel: opt.label,
                                        line: opt.line,
                                        bookmaker: opt.bookmaker,
                                        odds: opt.odds,
                                        modelProb: opt.modelProb,
                                        pushProb: opt.pushProb,
                                        ev: opt.ev,
                                        modelType: selectedModel,
                                        homeLambda: adjustedMatch.homeLambda,
                                        awayLambda: adjustedMatch.awayLambda,
                                        homeElo: adjustedMatch.homeElo,
                                        awayElo: adjustedMatch.awayElo,
                                        bivariateCov: adjustedMatch.bivariateCov,
                                        rho: adjustedMatch.rho,
                                        alpha: adjustedMatch.alpha,
                                        mlFeatures: adjustedMatch.mlFeatures,
                                      })
                                    }
                                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                                      inParlay
                                        ? 'border-[#3FF4E5]/70 bg-[#3FF4E5]/20 text-slate-950 dark:text-[#3FF4E5]'
                                        : 'border-slate-900/[0.1] dark:border-white/[0.1] text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.07]'
                                    }`}
                                  >
                                    <Layers className="h-3 w-3" />
                                    <span>{inParlay ? 'En parlay' : '+ Parlay'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onPlaceDerivedBet(adjustedMatch, opt, selectedModel);
                                      setPlacedDerivedId(opt.optionId);
                                      setTimeout(() => {
                                        setPlacedDerivedId((prev) =>
                                          prev === opt.optionId ? null : prev
                                        );
                                      }, 1800);
                                    }}
                                    className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                                      isPlaced || isActionablePick
                                        ? 'bg-[#ABF43F] hover:bg-[#bdf762] text-[#090909]'
                                        : 'bg-slate-900 text-white dark:bg-white/15 dark:text-slate-100 hover:opacity-90'
                                    }`}
                                  >
                                    {isPlaced ? 'OK' : 'Apostar'}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* Alternative Totals Ladder (O/U) for All Sports */}
          {altTotals && altTotals.length > 0 && (
            <div className="glass-card rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Escalera de Totales Alternativos (O/U{' '}
                    {altTotals[0].line.toFixed(1)} – {altTotals[altTotals.length - 1].line.toFixed(1)})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Probabilidad real y cuota justa con {MODEL_META[selectedModel].shortName}
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {sportInfo.rateLabel} Total{' '}
                  {(adjustedMatch.homeLambda + adjustedMatch.awayLambda).toFixed(
                    isHighScoring ? 1 : 2
                  )}
                </span>
              </div>

              <div className="space-y-2">
                {altTotals.map((row) => {
                  const overPct = row.overProb * 100;
                  const underPct = row.underProb * 100;
                  const overDominant = overPct >= 65 && !row.liveOverOutcome;
                  const underDominant = underPct >= 65 && !row.liveUnderOutcome;

                  return (
                    <div
                      key={row.line}
                      className={`rounded-lg border px-3 py-2.5 bg-white/55 dark:bg-white/[0.03] ${
                        row.isOfficialLine
                          ? 'border-emerald-500/40 dark:border-[#ABF43F]/40'
                          : 'border-slate-900/[0.08] dark:border-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            O/U {row.line.toFixed(1)}
                          </span>
                          {row.isOfficialLine && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-700 dark:bg-[#ABF43F]/15 dark:text-[#ABF43F]">
                              Línea oficial · {row.bookmaker ?? pick.marketLine.bookmaker}
                            </span>
                          )}
                        </div>
                        {row.liveOverOutcome === 'won' ? (
                          <span className="text-[10px] font-semibold font-mono tabular-nums text-emerald-700 dark:text-[#ABF43F]">
                            Más ✓ · Menos ✕
                          </span>
                        ) : row.isOfficialLine && row.realOverOdds && row.realUnderOdds ? (
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            Cuota {row.realOverOdds.toFixed(2)} / {row.realUnderOdds.toFixed(2)}
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-3 text-[11px] font-mono tabular-nums">
                        <div className="flex items-baseline justify-between gap-1">
                          <span
                            className={
                              row.liveOverOutcome === 'won' || overDominant
                                ? 'font-semibold text-emerald-700 dark:text-[#ABF43F]'
                                : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            Más {overPct.toFixed(1)}%
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            Justa {row.fairOverOdds.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span
                            className={
                              row.liveUnderOutcome === 'lost'
                                ? 'text-[#FF3B4B] line-through opacity-75'
                                : underDominant
                                  ? 'font-semibold text-slate-900 dark:text-[#3FF4E5]'
                                  : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            Menos {underPct.toFixed(1)}%
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            Justa {row.fairUnderOdds.toFixed(2)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden flex">
                        <div
                          className={`h-full transition-all ${
                            row.liveOverOutcome === 'won' || overDominant
                              ? 'bg-emerald-500 dark:bg-[#ABF43F]'
                              : 'bg-slate-600 dark:bg-slate-400'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, overPct))}%` }}
                        />
                        <div
                          className={`h-full transition-all ${
                            row.liveUnderOutcome === 'lost'
                              ? 'bg-[#FF3B4B]/40'
                              : underDominant
                                ? 'bg-sky-500 dark:bg-[#3FF4E5]'
                                : 'bg-slate-300 dark:bg-white/15'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, underPct))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Probability Visual Bar */}
          <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Probabilidad Estimada vs Implícita del Mercado ({sideText})
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Margen casa (Vig): {(evaluated.overround * 100).toFixed(2)}%
              </span>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-600 dark:text-slate-300">
                    Modelo {MODEL_META[selectedModel].shortName}
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      evaluated.ev >= 0
                        ? 'text-slate-900 dark:text-[#ABF43F]'
                        : 'text-[#FF3B4B]'
                    }`}
                  >
                    {(evaluated.modelProb * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${
                      evaluated.ev >= 0 ? 'bg-[#ABF43F]' : 'bg-[#FF3B4B]'
                    }`}
                    style={{ width: `${Math.min(100, evaluated.modelProb * 100)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-600 dark:text-slate-400">
                    Mercado sin margen (Fair)
                  </span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-[#3FF4E5]">
                    {(evaluated.fairMarketProb * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#3FF4E5] transition-all duration-200"
                    style={{ width: `${Math.min(100, evaluated.fairMarketProb * 100)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-600 dark:text-slate-400">
                    Implícita en cuota ({evaluated.odds.toFixed(2)})
                  </span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {(evaluated.impliedProb * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-slate-500 dark:bg-white/35 transition-all duration-200"
                    style={{ width: `${Math.min(100, evaluated.impliedProb * 100)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Model Comparison Table */}
          <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Comparativa entre Modelos Predictivos ({sideText})
            </h3>
            <div className="overflow-x-auto border border-slate-200 dark:border-white/[0.08] rounded-lg dark:bg-white/[0.02]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-white/[0.08]">
                  <tr>
                    <th className="text-left font-medium py-2.5 px-3">Modelo</th>
                    <th className="text-right font-medium py-2.5 px-3">Prob.</th>
                    <th className="text-right font-medium py-2.5 px-3">Justa</th>
                    <th className="text-right font-medium py-2.5 px-3">Edge</th>
                    <th className="text-right font-medium py-2.5 px-3">+EV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06]">
                  {evaluated.modelComparisons.map((row) => (
                    <tr
                      key={row.modelType}
                      onClick={() => setSelectedModel(row.modelType)}
                      className={`cursor-pointer transition-colors ${
                        selectedModel === row.modelType
                          ? 'bg-[#ABF43F]/15 dark:bg-[#ABF43F]/[0.1]'
                          : 'hover:bg-slate-50 dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                        {MODEL_META[row.modelType].name}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {(row.modelProb * 100).toFixed(1)}%
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {row.fairOdds.toFixed(2)}
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-mono tabular-nums ${
                          row.edge >= 0
                            ? 'text-slate-900 dark:text-[#ABF43F]'
                            : 'text-[#FF3B4B]'
                        }`}
                      >
                        {row.edge >= 0 ? '+' : ''}
                        {(row.edge * 100).toFixed(1)}%
                      </td>
                      <td
                        className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                          row.ev > 0.02
                            ? 'text-slate-900 dark:text-[#ABF43F]'
                            : row.ev > 0
                              ? 'text-slate-800 dark:text-[#3FF4E5]'
                              : 'text-[#FF3B4B]'
                        }`}
                      >
                        {row.ev >= 0 ? '+' : ''}
                        {(row.ev * 100).toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Total Goals/Points Distribution Chart */}
          <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Distribución Esperada de {isHighScoring ? 'Puntos Totales' : 'Goles Totales'}
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Total = {(adjHomeLambda + adjAwayLambda).toFixed(isHighScoring ? 1 : 2)}{' '}
                {sportInfo.unit}
              </span>
            </div>
            <div className="h-44 w-full border border-slate-200 dark:border-white/[0.06] rounded-lg p-3 bg-white/60 dark:bg-white/[0.02]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={evaluated.totalDistribution}
                  margin={{ top: 8, right: 8, left: -22, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: chartTheme.axisTickFill }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                    tick={{ fontSize: 10, fill: chartTheme.axisTickFill }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: chartTheme.cursorFill }}
                    formatter={(value: unknown) => [
                      `${(Number(value) * 100).toFixed(2)}%`,
                      'Probabilidad',
                    ]}
                    labelFormatter={(lbl) => `${lbl} ${sportInfo.unit}`}
                    contentStyle={chartTheme.tooltipContentStyle}
                    labelStyle={chartTheme.tooltipLabelStyle}
                    itemStyle={chartTheme.tooltipItemStyle}
                  />
                  <ReferenceLine
                    x={String(Math.floor(pick.marketLine.line))}
                    stroke={chartTheme.referenceLineStroke}
                    strokeDasharray="3 3"
                  />
                  <Bar dataKey="modelProb" radius={[3, 3, 0, 0]}>
                    {evaluated.totalDistribution.map((entry) => {
                      const isWinningBin =
                        selectedSide === 'over' ? entry.isOver : !entry.isOver && !entry.isPush;
                      return (
                        <Cell
                          key={entry.label}
                          fill={isWinningBin ? '#ABF43F' : '#FF3B4B'}
                          fillOpacity={isWinningBin ? 0.9 : 0.35}
                        />
                      );
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Exact Scoreline Probability Heatmap */}
          <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Matriz de Marcadores ({isHighScoring ? 'Bandas de Puntos' : 'Marcadores Exactos'})
              </h3>
              <span className="text-slate-500 dark:text-slate-400">Verde neón: gana {sideText}</span>
            </div>
            <div className="overflow-x-auto border border-slate-200 dark:border-white/[0.06] rounded-lg p-3 bg-white/60 dark:bg-white/[0.02]">
              <div
                className="grid gap-1 text-center font-mono tabular-nums text-[11px]"
                style={{
                  gridTemplateColumns: `44px repeat(${awayAxis.length}, minmax(44px, 1fr))`,
                }}
              >
                <div className="text-[10px] text-slate-400 flex items-center justify-center">
                  L \ V
                </div>
                {awayAxis.map((a) => (
                  <div
                    key={`ah-${a}`}
                    className="py-1 font-semibold text-slate-500 dark:text-slate-400"
                  >
                    {a}
                  </div>
                ))}
                {homeAxis.map((h) => (
                  <React.Fragment key={`row-${h}`}>
                    <div className="py-1.5 font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-center">
                      {h}
                    </div>
                    {awayAxis.map((a) => {
                      const prob = cellLookup.get(`${h}-${a}`) ?? 0;
                      const tot = h + a;
                      const wins =
                        selectedSide === 'over'
                          ? tot > pick.marketLine.line
                          : tot < pick.marketLine.line;
                      const intensity = Math.min(1, prob / maxCellProb);
                      return (
                        <div
                          key={`${h}-${a}`}
                          title={`${pick.match.homeTeam} ${h} - ${a} ${pick.match.awayTeam}: ${(prob * 100).toFixed(2)}%`}
                          className="py-1.5 rounded-md border border-slate-200/70 dark:border-white/[0.06] transition-colors"
                          style={{
                            backgroundColor: wins
                              ? `rgba(171, 244, 63, ${0.12 + intensity * 0.45})`
                              : `rgba(148, 163, 184, ${0.06 + intensity * 0.2})`,
                          }}
                        >
                          <span
                            className={
                              wins
                                ? 'text-slate-900 dark:text-[#ABF43F] font-medium'
                                : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {(prob * 100).toFixed(1)}%
                          </span>
                        </div>
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Parameter Stress Testing */}
          <div className="glass-card rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowStressTest((prev) => !prev)}
                className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-[#ABF43F] transition-colors"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>
                  {showStressTest ? 'Ocultar' : 'Ajustar'} sensibilidad ({sportInfo.rateLabel}, Elo, λ₃, ρ, α)
                </span>
              </button>
              {isModified && (
                <button
                  type="button"
                  onClick={resetAdjustments}
                  className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restaurar
                </button>
              )}
            </div>

            {showStressTest && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      {sportInfo.rateLabel} Local
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {adjHomeLambda.toFixed(isHighScoring ? 1 : 2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={lambdaMin}
                    max={lambdaMax}
                    step={lambdaStep}
                    value={adjHomeLambda}
                    onChange={(e) => setAdjHomeLambda(Number(e.target.value))}
                    className="w-full accent-[#ABF43F]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      {sportInfo.rateLabel} Visitante
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {adjAwayLambda.toFixed(isHighScoring ? 1 : 2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={lambdaMin}
                    max={lambdaMax}
                    step={lambdaStep}
                    value={adjAwayLambda}
                    onChange={(e) => setAdjAwayLambda(Number(e.target.value))}
                    className="w-full accent-[#ABF43F]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Elo Local</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {adjHomeElo}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1350}
                    max={2150}
                    step={5}
                    value={adjHomeElo}
                    onChange={(e) => setAdjHomeElo(Number(e.target.value))}
                    className="w-full accent-[#ABF43F]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Elo Visitante</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {adjAwayElo}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1350}
                    max={2150}
                    step={5}
                    value={adjAwayElo}
                    onChange={(e) => setAdjAwayElo(Number(e.target.value))}
                    className="w-full accent-[#ABF43F]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      Covarianza Bivariada (λ₃)
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-[#ABF43F]">
                      {adjCov.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={isHighScoring ? 5 : 0.6}
                    step={isHighScoring ? 0.1 : 0.01}
                    value={adjCov}
                    onChange={(e) => setAdjCov(Number(e.target.value))}
                    className="w-full accent-[#ABF43F]"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      Sobredispersión NB (α)
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-[#3FF4E5]">
                      {adjAlpha.toFixed(3)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.01}
                    max={0.45}
                    step={0.01}
                    value={adjAlpha}
                    onChange={(e) => setAdjAlpha(Number(e.target.value))}
                    className="w-full accent-[#3FF4E5]"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Execution Footer */}
        <div className="px-6 py-4 border-t border-slate-900/[0.08] dark:border-white/[0.08] bg-white/60 dark:bg-white/[0.03] backdrop-blur-md shrink-0">
          {liveOutcome ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Mercado resuelto en vivo ({sideText})
                </p>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                  La condición ya se cumplió con el marcador actual; el registro de nuevas apuestas está cerrado.
                </p>
              </div>
              <div
                className={`px-4 py-2.5 rounded-lg text-sm font-semibold border whitespace-nowrap shrink-0 flex items-center justify-center gap-2 ${
                  liveOutcome === 'won'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:bg-[#ABF43F]/15 dark:border-[#ABF43F]/45 dark:text-[#ABF43F]'
                    : 'bg-[#FF3B4B]/15 border-[#FF3B4B]/40 text-[#FF3B4B]'
                }`}
              >
                {liveOutcome === 'won' ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Pronóstico ganado</span>
                  </>
                ) : (
                  <>
                    <X className="h-4 w-4" />
                    <span>Pronóstico perdido</span>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Stake sugerido ({bankrollConfig.strategy}) · Kelly completo:{' '}
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {(evaluated.kellyFull * 100).toFixed(2)}%
                  </span>
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Importe ({currencySymbol}):
                  </span>
                  <input
                    type="number"
                    min={1}
                    step={0.5}
                    value={stakeInput}
                    onChange={(e) => setStakeInput(e.target.value)}
                    className="w-28 px-2.5 py-1.5 text-sm font-mono tabular-nums rounded-lg border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-white/[0.05] text-slate-900 dark:text-slate-50 focus:outline-none focus:ring-2 focus:ring-[#ABF43F]"
                  />
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {currentBankroll > 0
                      ? `${(((Number(stakeInput) || 0) / currentBankroll) * 100).toFixed(2)}% bank`
                      : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {(() => {
                  const totalsLegId = `${adjustedMatch.id}-totals-${selectedSide}-${pick.marketLine.line}`;
                  const inParlay = parlayLegIds.has(totalsLegId);
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        onToggleParlayLeg({
                          id: totalsLegId,
                          matchId: adjustedMatch.id,
                          sport: adjustedMatch.sport,
                          league: adjustedMatch.league,
                          matchLabel: `${adjustedMatch.homeTeam} vs ${adjustedMatch.awayTeam}`,
                          homeTeam: adjustedMatch.homeTeam,
                          awayTeam: adjustedMatch.awayTeam,
                          homeLogo: adjustedMatch.homeLogo,
                          awayLogo: adjustedMatch.awayLogo,
                          marketType: 'totals',
                          selectionKey: selectedSide,
                          marketLabel: sideText,
                          line: pick.marketLine.line,
                          bookmaker: pick.marketLine.bookmaker,
                          odds: evaluated.odds,
                          modelProb: evaluated.modelProb,
                          pushProb: evaluated.pushProb,
                          ev: evaluated.ev,
                          modelType: selectedModel,
                          homeLambda: adjustedMatch.homeLambda,
                          awayLambda: adjustedMatch.awayLambda,
                          homeElo: adjustedMatch.homeElo,
                          awayElo: adjustedMatch.awayElo,
                          bivariateCov: adjustedMatch.bivariateCov,
                          rho: adjustedMatch.rho,
                          alpha: adjustedMatch.alpha,
                          mlFeatures: adjustedMatch.mlFeatures,
                        })
                      }
                      className={`px-3.5 py-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                        inParlay
                          ? 'border-[#3FF4E5]/70 bg-[#3FF4E5]/20 text-slate-950 dark:text-[#3FF4E5]'
                          : 'border-slate-900/[0.12] dark:border-white/[0.12] text-slate-800 dark:text-slate-100 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>{inParlay ? 'En parlay' : '+ Parlay'}</span>
                    </button>
                  );
                })()}

                <button
                  type="button"
                  onClick={handleConfirmBet}
                  className={`px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ABF43F] ${
                    justPlaced
                      ? 'bg-[#ABF43F] text-[#090909]'
                      : isPositiveEv
                        ? 'bg-[#ABF43F] hover:bg-[#bdf762] text-[#090909]'
                        : 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-slate-200 text-white dark:text-slate-950'
                  }`}
                >
                  {justPlaced ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>Apuesta registrada</span>
                    </>
                  ) : (
                    <span>Registrar apuesta</span>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
