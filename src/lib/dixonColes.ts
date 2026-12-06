import type {
  BankrollConfig,
  BetSide,
  EvaluatedPick,
  LiveMatch,
  MarketLine,
  MatchMlFeatures,
  ModelComparisonRow,
  ModelType,
  ScoreCell,
  SportId,
  TotalGoalBin,
} from '../types/quant.ts';

// Precomputed log-factorials up to 260 for exact discrete distributions
const LOG_FACT: number[] = [0];
for (let i = 1; i <= 260; i++) {
  LOG_FACT[i] = LOG_FACT[i - 1] + Math.log(i);
}

/**
 * Lanczos approximation for ln(Gamma(z)), accurate to ~1e-12 for z > 0.
 */
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (zm + i);
  }
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function logFact(k: number): number {
  if (k <= 260) return LOG_FACT[k];
  return logGamma(k + 1);
}

export function poissonPmf(k: number, lambda: number): number {
  if (k < 0 || !Number.isFinite(lambda) || lambda <= 0) return k === 0 ? 1 : 0;
  return Math.exp(k * Math.log(lambda) - lambda - logFact(k));
}

/**
 * Exact Bivariate Poisson PMF (Holgate 1964 / Karlis & Ntzoufras 2003):
 * X = U1 + U3, Y = U2 + U3 where U1 ~ Pois(l1), U2 ~ Pois(l2), U3 ~ Pois(l3).
 * Covariance(X, Y) = l3 >= 0, capturing shared match tempo / openness.
 */
export function bivariatePoissonPmf(
  x: number,
  y: number,
  homeRate: number,
  awayRate: number,
  covLambda3: number
): number {
  const l3 = Math.max(0, Math.min(covLambda3, Math.min(homeRate, awayRate) * 0.65));
  const l1 = Math.max(1e-5, homeRate - l3);
  const l2 = Math.max(1e-5, awayRate - l3);

  if (l3 <= 1e-6) {
    return poissonPmf(x, homeRate) * poissonPmf(y, awayRate);
  }

  const baseLog = -(l1 + l2 + l3);
  const minXY = Math.min(x, y);
  let sum = 0;

  for (let k = 0; k <= minXY; k++) {
    const termLog =
      baseLog +
      (x - k) * Math.log(l1) -
      logFact(x - k) +
      (y - k) * Math.log(l2) -
      logFact(y - k) +
      k * Math.log(l3) -
      logFact(k);
    sum += Math.exp(termLog);
  }
  return sum;
}

/**
 * Negative Binomial PMF parameterized by mean (mu) and overdispersion (alpha > 0):
 * Variance = mu + alpha * mu^2; r = 1 / alpha; p = r / (r + mu).
 */
export function negativeBinomialPmf(k: number, mu: number, alpha: number): number {
  if (k < 0 || !Number.isFinite(mu) || mu <= 0) return k === 0 ? 1 : 0;
  if (!Number.isFinite(alpha) || alpha <= 1e-4) {
    return poissonPmf(k, mu);
  }
  const r = 1 / alpha;
  const p = r / (r + mu);
  const logProb =
    logGamma(k + r) -
    logGamma(r) -
    logFact(k) +
    r * Math.log(p) +
    k * Math.log(1 - p);
  return Math.exp(logProb);
}

/**
 * Standard Normal CDF via Abramowitz-Stegun erf approximation (for high-scoring NBA/NFL totals).
 */
function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-x * x));
  return 0.5 * (1 + sign * y);
}

function normalPdf(x: number, mean: number, sd: number): number {
  const z = (x - mean) / Math.max(sd, 0.1);
  return Math.exp(-0.5 * z * z) / (Math.max(sd, 0.1) * Math.sqrt(2 * Math.PI));
}

/**
 * Dixon-Coles (1997) tau correlation adjustment for low-scoring outcomes (0-0, 1-0, 0-1, 1-1).
 */
export function dixonColesTau(
  x: number,
  y: number,
  lambda: number,
  mu: number,
  rho: number
): number {
  if (rho === 0) return 1;
  const maxRho = Math.min(1 / Math.max(lambda * mu, 1e-6), 0.99);
  const minRho = Math.max(-1 / Math.max(lambda, 1e-6), -1 / Math.max(mu, 1e-6), -0.99);
  const safeRho = Math.max(minRho * 0.95, Math.min(maxRho * 0.95, rho));

  if (x === 0 && y === 0) return Math.max(0, 1 - lambda * mu * safeRho);
  if (x === 0 && y === 1) return Math.max(0, 1 + lambda * safeRho);
  if (x === 1 && y === 0) return Math.max(0, 1 + mu * safeRho);
  if (x === 1 && y === 1) return Math.max(0, 1 - safeRho);
  return 1;
}

/**
 * Elo + xG rate calibration:
 * Translates Elo rating differential & average team quality into adjusted scoring rates.
 * High-Elo clashes slightly raise technical efficiency; large Elo gaps tilt scoring toward favorite
 * and slightly increase total expected output in soccer/football mismatches.
 */
export function calibrateRatesWithElo(
  homeXg: number,
  awayXg: number,
  homeElo: number,
  awayElo: number,
  sport: SportId
): { calHome: number; calAway: number; eloWinProbHome: number } {
  const homeAdvElo = sport === 'soccer' ? 55 : sport === 'nba' ? 65 : sport === 'nhl' ? 35 : 50;
  const eloDiff = homeElo + homeAdvElo - awayElo;
  const eloWinProbHome = 1 / (1 + Math.pow(10, -eloDiff / 400));

  // Tilt relative to neutral 0.50 expectation (bounded gently so xG stays primary anchor)
  const strengthTilt = (eloWinProbHome - 0.5) * (sport === 'soccer' ? 0.22 : sport === 'nhl' ? 0.14 : 0.08);
  // Mismatch / elite quality total boost
  const avgElo = (homeElo + awayElo) / 2;
  const qualityFactor = 1 + Math.max(-0.04, Math.min(0.05, ((avgElo - 1650) / 1000) * 0.08));
  const mismatchFactor =
    1 + Math.min(0.045, (Math.abs(homeElo - awayElo) / 600) * (sport === 'soccer' ? 0.04 : 0.025));

  const calHome = Math.max(0.2, homeXg * (1 + strengthTilt) * qualityFactor * mismatchFactor);
  const calAway = Math.max(0.2, awayXg * (1 - strengthTilt * 0.85) * qualityFactor * mismatchFactor);

  return { calHome, calAway, eloWinProbHome };
}

/**
 * Gradient Boosted Decision Tree (GBDT) nonlinear interaction scorer.
 */
export function computeMlGbdtParameters(
  homeLambda: number,
  awayLambda: number,
  homeElo: number,
  awayElo: number,
  features: MatchMlFeatures,
  sport: SportId
): { adjHomeLambda: number; adjAwayLambda: number; tailAlpha: number; overBoostLogit: number } {
  const { paceIndex, volatilityIndex, shotQualityDiff, defensiveFragility, restAdvantage } = features;

  // Tree 1: Pace x Defensive fragility interaction
  let tree1 = 0;
  if (paceIndex >= 1.07 && defensiveFragility >= 1.06) {
    tree1 = 0.075;
  } else if (paceIndex <= 0.94 && defensiveFragility <= 0.94) {
    tree1 = -0.07;
  } else {
    tree1 = (paceIndex - 1.0) * 0.3 + (defensiveFragility - 1.0) * 0.22;
  }

  // Tree 2: Shot quality / EPA efficiency
  let tree2 = 0;
  if (shotQualityDiff > 0.08) tree2 = 0.04;
  else if (shotQualityDiff < -0.08) tree2 = -0.036;
  else tree2 = shotQualityDiff * 0.28;

  // Tree 3: Elo competitiveness & rest interaction
  const eloGap = Math.abs(homeElo - awayElo);
  let tree3 = 0;
  if (eloGap < 70 && paceIndex >= 1.03) {
    // Tight high-tempo games stay competitive late (OT / empty net / late fouls in NBA)
    tree3 = sport === 'nba' || sport === 'nhl' ? 0.028 : 0.022;
  } else if (eloGap > 240 && sport === 'soccer') {
    tree3 = -0.018;
  }
  const restEffect = Math.max(-0.025, Math.min(0.025, restAdvantage * 0.01));

  // Scale down multiplier for high-scoring sports where 4% = ~9 points in NBA
  const scaleDamp = sport === 'nba' ? 0.38 : sport === 'football' ? 0.58 : 0.78;
  const totalMultiplier = Math.max(
    0.9,
    Math.min(1.12, 1 + scaleDamp * (tree1 + tree2 + tree3))
  );

  const adjHomeLambda = Math.max(0.2, homeLambda * totalMultiplier * (1 + restEffect));
  const adjAwayLambda = Math.max(0.2, awayLambda * totalMultiplier * (1 - restEffect * 0.5));

  const tailAlpha = Math.max(
    0.015,
    Math.min(0.38, volatilityIndex * (sport === 'nba' ? 0.14 : sport === 'football' ? 0.35 : 0.82))
  );
  const overBoostLogit = (tree1 + tree2) * 0.28;

  return { adjHomeLambda, adjAwayLambda, tailAlpha, overBoostLogit };
}

export interface TotalsDistributionResult {
  overProb: number;
  underProb: number;
  pushProb: number;
  scoreMatrix: ScoreCell[];
  matrixMaxGoals: number;
  totalDistribution: TotalGoalBin[];
  expectedTotal: number;
}

const DEFAULT_ML_FEATURES: MatchMlFeatures = {
  paceIndex: 1.02,
  volatilityIndex: 0.16,
  shotQualityDiff: 0.02,
  defensiveFragility: 1.01,
  restAdvantage: 0,
};

export function getEnsembleWeights(sport: SportId): {
  biv: number;
  dc: number;
  nb: number;
  ml: number;
} {
  switch (sport) {
    case 'soccer':
      return { biv: 0.36, dc: 0.30, nb: 0.10, ml: 0.24 };
    case 'nba':
      return { biv: 0.30, dc: 0.15, nb: 0.10, ml: 0.45 };
    case 'nhl':
      return { biv: 0.40, dc: 0.08, nb: 0.22, ml: 0.30 };
    case 'football':
      return { biv: 0.28, dc: 0.10, nb: 0.14, ml: 0.48 };
  }
}

/**
 * Post-model temperature calibration (Platt scaling in logit space) to reduce tail overconfidence
 * and improve empirical Brier Score / Log-Loss across all sports.
 */
function calibrateBinaryProbs(
  overProb: number,
  underProb: number,
  sport: SportId
): { overProb: number; underProb: number } {
  const nonPush = overProb + underProb;
  if (nonPush <= 0.01) return { overProb, underProb };
  const p = Math.min(0.97, Math.max(0.03, overProb / nonPush));
  const logit = Math.log(p / (1 - p));
  const temp = sport === 'nba' ? 1.12 : sport === 'football' ? 1.1 : 1.07;
  const calP = 1 / (1 + Math.exp(-logit / temp));
  return {
    overProb: calP * nonPush,
    underProb: (1 - calP) * nonPush,
  };
}

function computeSingleModelDistribution(
  homeLambda: number,
  awayLambda: number,
  line: number,
  rho: number,
  alpha: number,
  bivariateCov: number,
  homeElo: number,
  awayElo: number,
  mlFeatures: MatchMlFeatures,
  modelType: Exclude<ModelType, 'ensemble'>,
  sport: SportId,
  league?: string
): TotalsDistributionResult {
  const eloCal = calibrateRatesWithElo(homeLambda, awayLambda, homeElo, awayElo, sport);
  const mlParams =
    modelType === 'ml-gbdt'
      ? computeMlGbdtParameters(eloCal.calHome, eloCal.calAway, homeElo, awayElo, mlFeatures, sport)
      : null;

  // Bivariate Poisson + xG + Elo uses Elo-calibrated xG rates + shared covariance lambda_3
  const hMean =
    modelType === 'bivariate-poisson-xg-elo'
      ? eloCal.calHome
      : modelType === 'ml-gbdt'
        ? mlParams!.adjHomeLambda
        : homeLambda;
  const aMean =
    modelType === 'bivariate-poisson-xg-elo'
      ? eloCal.calAway
      : modelType === 'ml-gbdt'
        ? mlParams!.adjAwayLambda
        : awayLambda;

  // High-scoring sports: NBA (~224 pts) & NFL (~46 pts) / NCAAF (~54 pts)
  if (sport === 'nba' || sport === 'football') {
    const totalMean = Math.max(12, hMean + aMean);
    const isCollegeFootball =
      sport === 'football' && typeof league === 'string' && /ncaa|college/i.test(league);
    // Empirical total-score standard deviations separated cleanly for NBA, NFL, and NCAAF
    const baseSd = sport === 'nba' ? 16.8 : isCollegeFootball ? 15.6 : 13.2;
    const covBoost =
      modelType === 'bivariate-poisson-xg-elo' ? Math.sqrt(Math.max(0, bivariateCov)) * 0.7 : 0;
    const dispBoost =
      modelType === 'negative-binomial'
        ? Math.sqrt(1 + Math.min(alpha, 0.14) * (sport === 'nba' ? 2.4 : 1.9))
        : modelType === 'ml-gbdt'
          ? 1 + mlParams!.tailAlpha * 0.25
          : 1;
    const sd = baseSd * dispBoost + covBoost;

    const isIntegerLine = Math.abs(line - Math.round(line)) < 1e-6;
    let overProb: number;
    let underProb: number;
    let pushProb = 0;

    if (isIntegerLine) {
      // Continuity correction around integer total
      underProb = normalCdf((line - 0.5 - totalMean) / sd);
      overProb = 1 - normalCdf((line + 0.5 - totalMean) / sd);
      pushProb = Math.max(0, 1 - overProb - underProb);
    } else {
      underProb = normalCdf((line - totalMean) / sd);
      overProb = 1 - underProb;
    }

    if (mlParams && Math.abs(mlParams.overBoostLogit) > 1e-4 && overProb > 0.03 && underProb > 0.03) {
      const nonPush = Math.max(0.01, overProb + underProb);
      const ratio = overProb / nonPush;
      const logit = Math.log(ratio / (1 - ratio)) + mlParams.overBoostLogit;
      const adjRatio = 1 / (1 + Math.exp(-logit));
      overProb = adjRatio * nonPush;
      underProb = (1 - adjRatio) * nonPush;
    }

    const calibrated = calibrateBinaryProbs(overProb, underProb, sport);
    overProb = calibrated.overProb;
    underProb = calibrated.underProb;

    // Build focused bucketed distribution chart around the line
    const binStep = sport === 'nba' ? 4 : 3;
    const centerLine = Math.round(line);
    const totalDistribution: TotalGoalBin[] = [];
    for (let offset = -5; offset <= 5; offset++) {
      const binVal = centerLine + offset * binStep;
      const binProb =
        normalCdf((binVal + binStep / 2 - totalMean) / sd) -
        normalCdf((binVal - binStep / 2 - totalMean) / sd);
      totalDistribution.push({
        goals: binVal,
        label: String(binVal),
        modelProb: Math.max(0, binProb),
        isOver: binVal > line,
        isPush: Math.abs(binVal - line) < 0.5,
      });
    }

    // Build compact score grid around projected home/away points
    const stepPts = sport === 'nba' ? 5 : 3;
    const hCenter = Math.round(hMean / stepPts) * stepPts;
    const aCenter = Math.round(aMean / stepPts) * stepPts;
    const teamSd = sd / Math.SQRT2;
    const scoreMatrix: ScoreCell[] = [];
    for (let hi = -2; hi <= 3; hi++) {
      for (let ai = -2; ai <= 3; ai++) {
        const hPts = Math.max(0, hCenter + hi * stepPts);
        const aPts = Math.max(0, aCenter + ai * stepPts);
        const prob =
          normalPdf(hPts, hMean, teamSd) *
          stepPts *
          normalPdf(aPts, aMean, teamSd) *
          stepPts;
        scoreMatrix.push({
          homeGoals: hPts,
          awayGoals: aPts,
          probability: prob,
          totalGoals: hPts + aPts,
        });
      }
    }

    return {
      overProb,
      underProb,
      pushProb,
      scoreMatrix,
      matrixMaxGoals: 5,
      totalDistribution,
      expectedTotal: totalMean,
    };
  }

  // Exact discrete bivariate grid for Fútbol (Soccer) and NHL
  const maxGoals = sport === 'soccer' ? 11 : 14;
  const displayMax = sport === 'soccer' ? 5 : 6;
  const effectiveAlpha =
    modelType === 'negative-binomial'
      ? Math.max(0.01, Math.min(alpha, 0.14))
      : modelType === 'ml-gbdt'
        ? Math.min(mlParams!.tailAlpha, 0.18)
        : 0;
  // Dixon-Coles low-score tau is calibrated for soccer; dampen strongly in NHL where 0-0/1-0 are rare
  const effectiveRho =
    modelType === 'dixon-coles' ? (sport === 'nhl' ? rho * 0.35 : rho) : 0;
  const useBivariate = modelType === 'bivariate-poisson-xg-elo';

  const rawGrid: number[][] = [];
  let sumAll = 0;

  for (let h = 0; h <= maxGoals; h++) {
    rawGrid[h] = [];
    for (let a = 0; a <= maxGoals; a++) {
      let p: number;
      if (useBivariate) {
        // Exact Holgate / Karlis-Ntzoufras Bivariate Poisson with xG + Elo rates & covariance lambda_3
        p = bivariatePoissonPmf(h, a, hMean, aMean, bivariateCov);
      } else if (effectiveAlpha > 0) {
        p = negativeBinomialPmf(h, hMean, effectiveAlpha) * negativeBinomialPmf(a, aMean, effectiveAlpha);
      } else {
        const ph = poissonPmf(h, hMean);
        const pa = poissonPmf(a, aMean);
        const tau = effectiveRho !== 0 ? dixonColesTau(h, a, hMean, aMean, effectiveRho) : 1;
        p = ph * pa * tau;
      }
      rawGrid[h][a] = p;
      sumAll += p;
    }
  }

  let overProb = 0;
  let underProb = 0;
  let pushProb = 0;
  const totalMap = new Map<number, number>();
  const scoreMatrix: ScoreCell[] = [];

  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      const p = sumAll > 0 ? rawGrid[h][a] / sumAll : 0;
      const tot = h + a;
      totalMap.set(tot, (totalMap.get(tot) ?? 0) + p);

      if (Math.abs(tot - line) < 1e-6) {
        pushProb += p;
      } else if (tot > line) {
        overProb += p;
      } else {
        underProb += p;
      }

      if (h <= displayMax && a <= displayMax) {
        scoreMatrix.push({
          homeGoals: h,
          awayGoals: a,
          probability: p,
          totalGoals: tot,
        });
      }
    }
  }

  if (mlParams && Math.abs(mlParams.overBoostLogit) > 1e-4 && overProb > 0.02 && underProb > 0.02) {
    const nonPush = Math.max(0.01, overProb + underProb);
    const baseRatio = overProb / nonPush;
    const logit = Math.log(baseRatio / (1 - baseRatio)) + mlParams.overBoostLogit;
    const adjustedRatio = 1 / (1 + Math.exp(-logit));
    overProb = adjustedRatio * nonPush;
    underProb = (1 - adjustedRatio) * nonPush;
  }

  const calibratedDiscrete = calibrateBinaryProbs(overProb, underProb, sport);
  overProb = calibratedDiscrete.overProb;
  underProb = calibratedDiscrete.underProb;

  const maxChartGoal = sport === 'soccer' ? 8 : 11;
  const totalDistribution: TotalGoalBin[] = [];
  for (let g = 0; g <= maxChartGoal; g++) {
    const p = totalMap.get(g) ?? 0;
    totalDistribution.push({
      goals: g,
      label: g === maxChartGoal ? `${g}+` : String(g),
      modelProb:
        g === maxChartGoal
          ? Array.from(totalMap.entries())
              .filter(([k]) => k >= maxChartGoal)
              .reduce((acc, [, v]) => acc + v, 0)
          : p,
      isOver: g > line,
      isPush: Math.abs(g - line) < 1e-6,
    });
  }

  return {
    overProb,
    underProb,
    pushProb,
    scoreMatrix,
    matrixMaxGoals: displayMax,
    totalDistribution,
    expectedTotal: hMean + aMean,
  };
}

/**
 * Computes totals distribution for any model including Sport-Adaptive Ensemble
 * (tailored weights per sport to maximize Brier calibration & out-of-sample hit rate).
 */
export function computeTotalsDistribution(
  homeLambda: number,
  awayLambda: number,
  line: number,
  rho: number,
  modelType: ModelType,
  sport: SportId,
  alpha = 0.15,
  mlFeatures: MatchMlFeatures = DEFAULT_ML_FEATURES,
  bivariateCov = 0.14,
  homeElo = 1750,
  awayElo = 1720,
  league?: string
): TotalsDistributionResult {
  if (modelType !== 'ensemble') {
    return computeSingleModelDistribution(
      homeLambda,
      awayLambda,
      line,
      rho,
      alpha,
      bivariateCov,
      homeElo,
      awayElo,
      mlFeatures,
      modelType,
      sport,
      league
    );
  }

  const biv = computeSingleModelDistribution(
    homeLambda,
    awayLambda,
    line,
    rho,
    alpha,
    bivariateCov,
    homeElo,
    awayElo,
    mlFeatures,
    'bivariate-poisson-xg-elo',
    sport,
    league
  );
  const dc = computeSingleModelDistribution(
    homeLambda,
    awayLambda,
    line,
    rho,
    alpha,
    bivariateCov,
    homeElo,
    awayElo,
    mlFeatures,
    'dixon-coles',
    sport,
    league
  );
  const nb = computeSingleModelDistribution(
    homeLambda,
    awayLambda,
    line,
    rho,
    alpha,
    bivariateCov,
    homeElo,
    awayElo,
    mlFeatures,
    'negative-binomial',
    sport,
    league
  );
  const ml = computeSingleModelDistribution(
    homeLambda,
    awayLambda,
    line,
    rho,
    alpha,
    bivariateCov,
    homeElo,
    awayElo,
    mlFeatures,
    'ml-gbdt',
    sport,
    league
  );

  const weights = getEnsembleWeights(sport);
  const wBiv = weights.biv;
  const wDc = weights.dc;
  const wNb = weights.nb;
  const wMl = weights.ml;

  const overProb = biv.overProb * wBiv + dc.overProb * wDc + nb.overProb * wNb + ml.overProb * wMl;
  const underProb =
    biv.underProb * wBiv + dc.underProb * wDc + nb.underProb * wNb + ml.underProb * wMl;
  const pushProb = biv.pushProb * wBiv + dc.pushProb * wDc + nb.pushProb * wNb + ml.pushProb * wMl;

  const scoreMap = new Map<string, ScoreCell>();
  const addCells = (cells: ScoreCell[], weight: number) => {
    for (const c of cells) {
      const key = `${c.homeGoals}-${c.awayGoals}`;
      const existing = scoreMap.get(key);
      if (existing) {
        existing.probability += c.probability * weight;
      } else {
        scoreMap.set(key, { ...c, probability: c.probability * weight });
      }
    }
  };
  addCells(biv.scoreMatrix, wBiv);
  addCells(dc.scoreMatrix, wDc);
  addCells(nb.scoreMatrix, wNb);
  addCells(ml.scoreMatrix, wMl);

  const totalDistribution: TotalGoalBin[] = biv.totalDistribution.map((bin, i) => ({
    ...bin,
    modelProb:
      bin.modelProb * wBiv +
      (dc.totalDistribution[i]?.modelProb ?? bin.modelProb) * wDc +
      (nb.totalDistribution[i]?.modelProb ?? bin.modelProb) * wNb +
      (ml.totalDistribution[i]?.modelProb ?? bin.modelProb) * wMl,
  }));

  return {
    overProb,
    underProb,
    pushProb,
    scoreMatrix: Array.from(scoreMap.values()),
    matrixMaxGoals: biv.matrixMaxGoals,
    totalDistribution,
    expectedTotal:
      biv.expectedTotal * wBiv +
      dc.expectedTotal * wDc +
      nb.expectedTotal * wNb +
      ml.expectedTotal * wMl,
  };
}

export function calculateStake(
  ev: number,
  kellyFull: number,
  currentBankroll: number,
  config: BankrollConfig
): { stake: number; stakePct: number } {
  if (ev <= 0 || currentBankroll <= 0) {
    return { stake: 0, stakePct: 0 };
  }

  let rawPct = 0;
  switch (config.strategy) {
    case 'kelly-quarter':
      rawPct = kellyFull * 0.25 * 100;
      break;
    case 'kelly-half':
      rawPct = kellyFull * 0.5 * 100;
      break;
    case 'kelly-full':
      rawPct = kellyFull * 100;
      break;
    case 'flat-percent':
      rawPct = config.flatPercent;
      break;
    case 'flat-fixed':
      rawPct = (config.flatFixed / currentBankroll) * 100;
      break;
  }

  const cappedPct = Math.max(0, Math.min(rawPct, config.maxStakePercent));
  const stake = Math.round((cappedPct / 100) * currentBankroll * 100) / 100;
  return {
    stake,
    stakePct: Math.round(cappedPct * 100) / 100,
  };
}

const BASE_MODELS: Exclude<ModelType, 'ensemble'>[] = [
  'bivariate-poisson-xg-elo',
  'dixon-coles',
  'negative-binomial',
  'ml-gbdt',
];

/**
 * Determines whether a Totals (Over/Under) condition is already mathematically
 * decided during a live match (since scores can only increase).
 */
export function getLiveTotalsOutcome(
  match: LiveMatch,
  side: BetSide,
  line: number
): 'won' | 'lost' | undefined {
  if (match.status !== 'live' || !match.liveScore) return undefined;
  const { home, away } = match.liveScore;
  if (!Number.isFinite(home) || !Number.isFinite(away)) return undefined;
  const currentTotal = home + away;
  if (currentTotal > line) {
    return side === 'over' ? 'won' : 'lost';
  }
  return undefined;
}

/**
 * Determines whether a derived soccer market (BTTS) is already mathematically
 * decided during a live match.
 */
export function getLiveDerivedOutcome(
  match: LiveMatch,
  marketType: '1x2' | 'btts' | 'asian-handicap',
  selectionKey: string
): 'won' | 'lost' | undefined {
  if (match.status !== 'live' || !match.liveScore) return undefined;
  const { home, away } = match.liveScore;
  if (!Number.isFinite(home) || !Number.isFinite(away)) return undefined;
  if (marketType === 'btts' && home >= 1 && away >= 1) {
    return selectionKey === 'btts_yes' ? 'won' : 'lost';
  }
  return undefined;
}

export function evaluateMarketLine(
  match: LiveMatch,
  marketLine: MarketLine,
  modelType: ModelType,
  currentBankroll: number,
  bankrollConfig: BankrollConfig
): [EvaluatedPick, EvaluatedPick] {
  const baseDists = new Map<Exclude<ModelType, 'ensemble'>, TotalsDistributionResult>();
  for (const m of BASE_MODELS) {
    baseDists.set(
      m,
      computeSingleModelDistribution(
        match.homeLambda,
        match.awayLambda,
        marketLine.line,
        match.rho,
        match.alpha,
        match.bivariateCov,
        match.homeElo,
        match.awayElo,
        match.mlFeatures,
        m,
        match.sport,
        match.league
      )
    );
  }

  const activeDist =
    modelType === 'ensemble'
      ? computeTotalsDistribution(
          match.homeLambda,
          match.awayLambda,
          marketLine.line,
          match.rho,
          'ensemble',
          match.sport,
          match.alpha,
          match.mlFeatures,
          match.bivariateCov,
          match.homeElo,
          match.awayElo,
          match.league
        )
      : baseDists.get(modelType)!;

  const impOver = 1 / marketLine.overOdds;
  const impUnder = 1 / marketLine.underOdds;
  const overround = impOver + impUnder - 1;
  const fairOver = impOver / (impOver + impUnder);
  const fairUnder = impUnder / (impOver + impUnder);

  const buildSide = (
    side: BetSide,
    odds: number,
    prevOdds: number | undefined,
    oppositeOdds: number,
    modelProb: number,
    impliedProb: number,
    fairMarketProb: number
  ): EvaluatedPick => {
    const loseProb = Math.max(0, 1 - modelProb - activeDist.pushProb);
    const ev = modelProb * (odds - 1) - loseProb;
    const edge = modelProb - impliedProb;
    const fairEdge = modelProb - fairMarketProb;
    const effectiveWinProb =
      activeDist.pushProb < 0.99 ? modelProb / (1 - activeDist.pushProb) : modelProb;
    const fairOdds = effectiveWinProb > 0.001 ? 1 / effectiveWinProb : 99;
    const b = odds - 1;
    const kellyFull = b > 0 && ev > 0 ? Math.max(0, ev / b) : 0;

    const liveOutcome = getLiveTotalsOutcome(match, side, marketLine.line);
    const { stake, stakePct } = liveOutcome
      ? { stake: 0, stakePct: 0 }
      : calculateStake(ev, kellyFull, currentBankroll, bankrollConfig);

    const modelComparisons: ModelComparisonRow[] = BASE_MODELS.map((m) => {
      const d = baseDists.get(m)!;
      const mProb = side === 'over' ? d.overProb : d.underProb;
      const mLose = Math.max(0, 1 - mProb - d.pushProb);
      const mEv = mProb * (odds - 1) - mLose;
      const mEdge = mProb - impliedProb;
      const mEff = d.pushProb < 0.99 ? mProb / (1 - d.pushProb) : mProb;
      return {
        modelType: m,
        modelProb: mProb,
        fairOdds: mEff > 0.001 ? 1 / mEff : 99,
        edge: mEdge,
        ev: mEv,
        isPositiveEv: mEv > 0.005,
      };
    });

    const consensusCount = modelComparisons.filter((c) => c.isPositiveEv).length;

    let confidenceTier: EvaluatedPick['confidenceTier'] = 'sin-valor';
    if (ev >= 0.055 && edge >= 0.03) confidenceTier = 'alto';
    else if (ev >= 0.025 && edge >= 0.015) confidenceTier = 'moderado';
    else if (ev > 0) confidenceTier = 'marginal';

    return {
      pickId: `${match.id}-${marketLine.line}-${side}`,
      match,
      marketLine,
      side,
      odds,
      prevOdds,
      oppositeOdds,
      modelType,
      modelProb,
      pushProb: activeDist.pushProb,
      impliedProb,
      fairMarketProb,
      overround,
      edge,
      fairEdge,
      ev,
      fairOdds,
      kellyFull,
      recommendedStakePct: stakePct,
      recommendedStake: stake,
      confidenceTier,
      scoreMatrix: activeDist.scoreMatrix,
      matrixMaxGoals: activeDist.matrixMaxGoals,
      totalDistribution: activeDist.totalDistribution,
      modelComparisons,
      consensusCount,
      liveOutcome,
    };
  };

  return [
    buildSide(
      'over',
      marketLine.overOdds,
      marketLine.prevOverOdds,
      marketLine.underOdds,
      activeDist.overProb,
      impOver,
      fairOver
    ),
    buildSide(
      'under',
      marketLine.underOdds,
      marketLine.prevUnderOdds,
      marketLine.overOdds,
      activeDist.underProb,
      impUnder,
      fairUnder
    ),
  ];
}

export function evaluateAllMatches(
  matches: LiveMatch[],
  modelType: ModelType,
  currentBankroll: number,
  bankrollConfig: BankrollConfig
): EvaluatedPick[] {
  const picks: EvaluatedPick[] = [];
  for (const match of matches) {
    for (const line of match.lines) {
      const [overPick, underPick] = evaluateMarketLine(
        match,
        line,
        modelType,
        currentBankroll,
        bankrollConfig
      );
      picks.push(overPick.ev >= underPick.ev ? overPick : underPick);
    }
  }
  return picks.sort((a, b) => b.ev - a.ev);
}

function deterministicUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (Math.abs(h) % 10000) / 10000;
}

function roundOdds(val: number): number {
  return Math.max(1.06, Math.min(18.0, Math.round(val * 100) / 100));
}

/**
 * Full discrete joint probability grid P(H=h, A=a) for low-scoring sports (Soccer / NHL)
 * under any model including Ensemble. Used both for Soccer Derived Markets (1X2, BTTS, Asian Handicap)
 * and exact Same-Game Parlay joint probability & correlation calculation.
 */
export function computeFullDiscreteGrid(
  homeLambda: number,
  awayLambda: number,
  rho: number,
  alpha: number,
  bivariateCov: number,
  homeElo: number,
  awayElo: number,
  mlFeatures: MatchMlFeatures,
  modelType: ModelType,
  sport: SportId
): number[][] {
  const maxGoals = sport === 'soccer' ? 10 : 12;

  const buildSingle = (m: Exclude<ModelType, 'ensemble'>): number[][] => {
    const eloCal = calibrateRatesWithElo(homeLambda, awayLambda, homeElo, awayElo, sport);
    const mlParams =
      m === 'ml-gbdt'
        ? computeMlGbdtParameters(eloCal.calHome, eloCal.calAway, homeElo, awayElo, mlFeatures, sport)
        : null;

    const hMean =
      m === 'bivariate-poisson-xg-elo'
        ? eloCal.calHome
        : m === 'ml-gbdt'
          ? mlParams!.adjHomeLambda
          : homeLambda * 0.45 + eloCal.calHome * 0.55;
    const aMean =
      m === 'bivariate-poisson-xg-elo'
        ? eloCal.calAway
        : m === 'ml-gbdt'
          ? mlParams!.adjAwayLambda
          : awayLambda * 0.45 + eloCal.calAway * 0.55;

    const effectiveAlpha =
      m === 'negative-binomial'
        ? Math.max(0.01, alpha)
        : m === 'ml-gbdt'
          ? mlParams!.tailAlpha
          : 0;
    const effectiveRho = m === 'dixon-coles' ? rho : 0;
    const useBiv = m === 'bivariate-poisson-xg-elo';

    const grid: number[][] = [];
    let total = 0;
    for (let h = 0; h <= maxGoals; h++) {
      grid[h] = [];
      for (let a = 0; a <= maxGoals; a++) {
        let p: number;
        if (useBiv) {
          p = bivariatePoissonPmf(h, a, hMean, aMean, bivariateCov);
        } else if (effectiveAlpha > 0) {
          p = negativeBinomialPmf(h, hMean, effectiveAlpha) * negativeBinomialPmf(a, aMean, effectiveAlpha);
        } else {
          const tau = effectiveRho !== 0 ? dixonColesTau(h, a, hMean, aMean, effectiveRho) : 1;
          p = poissonPmf(h, hMean) * poissonPmf(a, aMean) * tau;
        }
        grid[h][a] = p;
        total += p;
      }
    }

    if (total > 0) {
      for (let h = 0; h <= maxGoals; h++) {
        for (let a = 0; a <= maxGoals; a++) {
          grid[h][a] /= total;
        }
      }
    }
    return grid;
  };

  if (modelType !== 'ensemble') {
    return buildSingle(modelType);
  }

  const gBiv = buildSingle('bivariate-poisson-xg-elo');
  const gDc = buildSingle('dixon-coles');
  const gNb = buildSingle('negative-binomial');
  const gMl = buildSingle('ml-gbdt');

  const weights = getEnsembleWeights(sport);
  const out: number[][] = [];
  for (let h = 0; h <= maxGoals; h++) {
    out[h] = [];
    for (let a = 0; a <= maxGoals; a++) {
      out[h][a] =
        gBiv[h][a] * weights.biv +
        gDc[h][a] * weights.dc +
        gNb[h][a] * weights.nb +
        gMl[h][a] * weights.ml;
    }
  }
  return out;
}

/**
 * Derives 1X2 (Moneyline), Ambos Anotan (BTTS), and Hándicap Asiático (AH)
 * directly from the active bivariate goal matrix for soccer matches.
 */
export function computeSoccerDerivedMarkets(
  match: LiveMatch,
  modelType: ModelType,
  currentBankroll: number,
  bankrollConfig: BankrollConfig
): import('../types/quant.ts').SoccerDerivedMarkets {
  const grid = computeFullDiscreteGrid(
    match.homeLambda,
    match.awayLambda,
    match.rho,
    match.alpha,
    match.bivariateCov,
    match.homeElo,
    match.awayElo,
    match.mlFeatures,
    modelType,
    'soccer'
  );

  // Market reference matrix (slightly slower consensus Dixon-Coles without full Elo/cov calibration)
  const marketGrid = computeFullDiscreteGrid(
    match.homeLambda,
    match.awayLambda,
    match.rho * 0.4,
    match.alpha,
    match.bivariateCov * 0.45,
    match.homeElo,
    match.awayElo,
    match.mlFeatures,
    'dixon-coles',
    'soccer'
  );

  const summarizeGrid = (g: number[][], ahHomeLine: number) => {
    let homeWin = 0;
    let draw = 0;
    let awayWin = 0;
    let bttsYes = 0;
    let bttsNo = 0;
    let ahHome = 0;
    let ahAway = 0;
    let ahPush = 0;

    for (let h = 0; h < g.length; h++) {
      for (let a = 0; a < g[h].length; a++) {
        const p = g[h][a];
        if (h > a) homeWin += p;
        else if (h === a) draw += p;
        else awayWin += p;

        if (h >= 1 && a >= 1) bttsYes += p;
        else bttsNo += p;

        const diff = h - a + ahHomeLine;
        if (Math.abs(diff) < 1e-6) ahPush += p;
        else if (diff > 0) ahHome += p;
        else ahAway += p;
      }
    }
    return { homeWin, draw, awayWin, bttsYes, bttsNo, ahHome, ahAway, ahPush };
  };

  // Use real bookmaker spread line whenever ESPN/DraftKings publishes one; otherwise derive from expected goal diff
  const realSpread = match.realMarketOdds?.spread;
  const realMoneyline = match.realMarketOdds?.moneyline;
  const expectedDiff = match.homeLambda - match.awayLambda + (match.homeElo - match.awayElo) / 600;
  let ahHomeLine = 0;
  if (realSpread && Number.isFinite(realSpread.homeLine)) {
    ahHomeLine = realSpread.homeLine;
  } else if (expectedDiff >= 1.15) ahHomeLine = -1.5;
  else if (expectedDiff >= 0.72) ahHomeLine = -1.0;
  else if (expectedDiff >= 0.28) ahHomeLine = -0.5;
  else if (expectedDiff <= -1.15) ahHomeLine = 1.5;
  else if (expectedDiff <= -0.72) ahHomeLine = 1.0;
  else if (expectedDiff <= -0.28) ahHomeLine = 0.5;
  else ahHomeLine = 0;

  const modelStats = summarizeGrid(grid, ahHomeLine);
  const mktStats = summarizeGrid(marketGrid, ahHomeLine);
  const bookmaker = match.realMarketOdds?.bookmaker ?? match.lines[0]?.bookmaker ?? 'Pinnacle';

  const buildOption = (
    marketType: '1x2' | 'btts' | 'asian-handicap',
    selectionKey: 'home' | 'draw' | 'away' | 'btts_yes' | 'btts_no' | 'ah_home' | 'ah_away',
    label: string,
    shortLabel: string,
    line: number,
    modelProb: number,
    pushProb: number,
    marketFairProb: number,
    vigFactor: number,
    seedSuffix: string,
    realOddsOverride?: number
  ): import('../types/quant.ts').DerivedSoccerOption => {
    const isRealOdds =
      typeof realOddsOverride === 'number' && Number.isFinite(realOddsOverride) && realOddsOverride > 1.01;
    let odds: number;
    if (isRealOdds) {
      odds = roundOdds(realOddsOverride);
    } else {
      const bias = (deterministicUnit(`${match.id}-${seedSuffix}`) - 0.5) * 0.034;
      const adjMarketProb = Math.max(0.05, Math.min(0.93, marketFairProb + bias));
      odds = roundOdds(1 / (adjMarketProb * vigFactor));
    }
    const impliedProb = 1 / odds;
    const loseProb = Math.max(0, 1 - modelProb - pushProb);
    const ev = modelProb * (odds - 1) - loseProb;
    const edge = modelProb - impliedProb;
    const effWinProb = pushProb < 0.99 ? modelProb / (1 - pushProb) : modelProb;
    const fairOdds = effWinProb > 0.005 ? 1 / effWinProb : 99;
    const kellyFull = odds > 1 && ev > 0 ? Math.max(0, ev / (odds - 1)) : 0;
    const liveOutcome = getLiveDerivedOutcome(match, marketType, selectionKey);
    const { stake } = liveOutcome
      ? { stake: 0 }
      : calculateStake(ev, kellyFull, currentBankroll, bankrollConfig);

    return {
      optionId: `${match.id}-${marketType}-${selectionKey}-${line}`,
      marketType,
      selectionKey,
      label,
      shortLabel,
      line,
      odds,
      modelProb,
      pushProb,
      impliedProb,
      fairOdds,
      edge,
      ev,
      kellyFull,
      recommendedStake: stake,
      bookmaker,
      isRealOdds,
      liveOutcome,
    };
  };

  const vig1x2 = 1.038;
  const oneXTwo = [
    buildOption(
      '1x2',
      'home',
      `Gana ${match.homeTeam} (1)`,
      '1 · Local',
      0,
      modelStats.homeWin,
      0,
      mktStats.homeWin,
      vig1x2,
      '1x2-home',
      realMoneyline?.home
    ),
    buildOption(
      '1x2',
      'draw',
      'Empate (X)',
      'X · Empate',
      0,
      modelStats.draw,
      0,
      mktStats.draw,
      vig1x2,
      '1x2-draw',
      realMoneyline?.draw
    ),
    buildOption(
      '1x2',
      'away',
      `Gana ${match.awayTeam} (2)`,
      '2 · Visitante',
      0,
      modelStats.awayWin,
      0,
      mktStats.awayWin,
      vig1x2,
      '1x2-away',
      realMoneyline?.away
    ),
  ];

  const vigBtts = 1.035;
  const btts = [
    buildOption(
      'btts',
      'btts_yes',
      'Ambos Anotan · Sí (BTTS)',
      'BTTS Sí',
      0,
      modelStats.bttsYes,
      0,
      mktStats.bttsYes,
      vigBtts,
      'btts-yes'
    ),
    buildOption(
      'btts',
      'btts_no',
      'Ambos Anotan · No (BTTS)',
      'BTTS No',
      0,
      modelStats.bttsNo,
      0,
      mktStats.bttsNo,
      vigBtts,
      'btts-no'
    ),
  ];

  const ahNonPushMkt = Math.max(0.1, mktStats.ahHome + mktStats.ahAway);
  const fmtAh = (val: number) => (val > 0 ? `+${val.toFixed(1)}` : val === 0 ? '0.0' : val.toFixed(1));
  const awayAhLine = ahHomeLine === 0 ? 0 : -ahHomeLine;
  const vigAh = 1.028;

  const asianHandicap = {
    homeLine: ahHomeLine,
    options: [
      buildOption(
        'asian-handicap',
        'ah_home',
        `${match.homeTeam} AH ${fmtAh(ahHomeLine)}`,
        `Local ${fmtAh(ahHomeLine)}`,
        ahHomeLine,
        modelStats.ahHome,
        modelStats.ahPush,
        mktStats.ahHome / ahNonPushMkt,
        vigAh,
        'ah-home',
        realSpread?.homeOdds
      ),
      buildOption(
        'asian-handicap',
        'ah_away',
        `${match.awayTeam} AH ${fmtAh(awayAhLine)}`,
        `Visit. ${fmtAh(awayAhLine)}`,
        awayAhLine,
        modelStats.ahAway,
        modelStats.ahPush,
        mktStats.ahAway / ahNonPushMkt,
        vigAh,
        'ah-away',
        realSpread?.awayOdds
      ),
    ],
  };

  return { oneXTwo, btts, asianHandicap };
}

/**
 * Computes Moneyline + Handicap/Spread/Puck Line (+ BTTS for soccer) for any sport.
 * Uses the exact discrete bivariate matrix for Soccer & NHL (with OT/SO resolution for NHL)
 * and a calibrated Normal margin distribution for NBA & NFL/NCAAF.
 */
export function computeDerivedMarkets(
  match: LiveMatch,
  modelType: ModelType,
  currentBankroll: number,
  bankrollConfig: BankrollConfig
): import('../types/quant.ts').MatchDerivedMarkets {
  if (match.sport === 'soccer') {
    const soccer = computeSoccerDerivedMarkets(match, modelType, currentBankroll, bankrollConfig);
    return {
      moneyline: soccer.oneXTwo,
      btts: soccer.btts,
      handicap: {
        homeLine: soccer.asianHandicap.homeLine,
        label: 'Hándicap Asiático',
        options: soccer.asianHandicap.options,
      },
    };
  }

  const realMoneyline = match.realMarketOdds?.moneyline;
  const realSpread = match.realMarketOdds?.spread;
  const bookmaker = match.realMarketOdds?.bookmaker ?? match.lines[0]?.bookmaker ?? 'DraftKings';
  const fmtLine = (val: number) => {
    if (Math.abs(val) < 1e-6) return '0.0';
    return val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1);
  };

  const buildOption = (
    marketType: '1x2' | 'asian-handicap',
    selectionKey: 'home' | 'away' | 'ah_home' | 'ah_away',
    label: string,
    shortLabel: string,
    line: number,
    modelProb: number,
    pushProb: number,
    marketFairProb: number,
    vigFactor: number,
    seedSuffix: string,
    realOddsOverride?: number
  ): import('../types/quant.ts').DerivedSoccerOption => {
    const isRealOdds =
      typeof realOddsOverride === 'number' &&
      Number.isFinite(realOddsOverride) &&
      realOddsOverride > 1.01;
    let odds: number;
    if (isRealOdds) {
      odds = roundOdds(realOddsOverride);
    } else {
      const bias = (deterministicUnit(`${match.id}-${seedSuffix}`) - 0.5) * 0.03;
      const adjMarketProb = Math.max(0.06, Math.min(0.94, marketFairProb + bias));
      odds = roundOdds(1 / (adjMarketProb * vigFactor));
    }
    const impliedProb = 1 / odds;
    const loseProb = Math.max(0, 1 - modelProb - pushProb);
    const ev = modelProb * (odds - 1) - loseProb;
    const edge = modelProb - impliedProb;
    const effWinProb = pushProb < 0.99 ? modelProb / (1 - pushProb) : modelProb;
    const fairOdds = effWinProb > 0.005 ? 1 / effWinProb : 99;
    const kellyFull = odds > 1 && ev > 0 ? Math.max(0, ev / (odds - 1)) : 0;
    const liveOutcome = getLiveDerivedOutcome(match, marketType, selectionKey);
    const { stake } = liveOutcome
      ? { stake: 0 }
      : calculateStake(ev, kellyFull, currentBankroll, bankrollConfig);

    return {
      optionId: `${match.id}-${marketType}-${selectionKey}-${line}`,
      marketType,
      selectionKey,
      label,
      shortLabel,
      line,
      odds,
      modelProb,
      pushProb,
      impliedProb,
      fairOdds,
      edge,
      ev,
      kellyFull,
      recommendedStake: stake,
      bookmaker,
      isRealOdds,
      liveOutcome,
    };
  };

  if (match.sport === 'nhl') {
    const grid = computeFullDiscreteGrid(
      match.homeLambda,
      match.awayLambda,
      match.rho,
      match.alpha,
      match.bivariateCov,
      match.homeElo,
      match.awayElo,
      match.mlFeatures,
      modelType,
      'nhl'
    );
    const marketGrid = computeFullDiscreteGrid(
      match.homeLambda,
      match.awayLambda,
      match.rho * 0.35,
      match.alpha,
      match.bivariateCov * 0.45,
      match.homeElo,
      match.awayElo,
      match.mlFeatures,
      'bivariate-poisson-xg-elo',
      'nhl'
    );

    const summarizeNhlGrid = (g: number[][], puckLineHome: number) => {
      let regHome = 0;
      let regDraw = 0;
      let regAway = 0;
      for (let h = 0; h < g.length; h++) {
        for (let a = 0; a < g[h].length; a++) {
          const p = g[h][a];
          if (h > a) regHome += p;
          else if (h === a) regDraw += p;
          else regAway += p;
        }
      }
      // OT/SO resolves regulation ties by 1 goal, tilting slightly toward stronger side
      const otHomeShare = 0.5 + Math.max(-0.08, Math.min(0.08, (regHome - regAway) * 0.22));
      const mlHome = regHome + regDraw * otHomeShare;
      const mlAway = Math.max(0.01, 1 - mlHome);

      let plHome = 0;
      let plAway = 0;
      let plPush = 0;
      for (let h = 0; h < g.length; h++) {
        for (let a = 0; a < g[h].length; a++) {
          const p = g[h][a];
          if (h === a) {
            // Regulation tie -> OT winner wins by exactly 1 goal
            const homeOtDiff = 1 + puckLineHome;
            if (Math.abs(homeOtDiff) < 1e-6) plPush += p * otHomeShare;
            else if (homeOtDiff > 0) plHome += p * otHomeShare;
            else plAway += p * otHomeShare;

            const awayOtDiff = -1 + puckLineHome;
            if (Math.abs(awayOtDiff) < 1e-6) plPush += p * (1 - otHomeShare);
            else if (awayOtDiff > 0) plHome += p * (1 - otHomeShare);
            else plAway += p * (1 - otHomeShare);
          } else {
            const diff = h - a + puckLineHome;
            if (Math.abs(diff) < 1e-6) plPush += p;
            else if (diff > 0) plHome += p;
            else plAway += p;
          }
        }
      }
      return { mlHome, mlAway, plHome, plAway, plPush };
    };

    const defaultPuckLine = match.homeLambda >= match.awayLambda ? -1.5 : 1.5;
    const homeLine =
      realSpread && Number.isFinite(realSpread.homeLine) ? realSpread.homeLine : defaultPuckLine;
    const awayLine = homeLine === 0 ? 0 : -homeLine;

    const modelStats = summarizeNhlGrid(grid, homeLine);
    const mktStats = summarizeNhlGrid(marketGrid, homeLine);
    const plNonPushMkt = Math.max(0.1, mktStats.plHome + mktStats.plAway);

    return {
      moneyline: [
        buildOption(
          '1x2',
          'home',
          `Gana ${match.homeTeam} (ML)`,
          'Local · ML',
          0,
          modelStats.mlHome,
          0,
          mktStats.mlHome,
          1.042,
          'nhl-ml-home',
          realMoneyline?.home
        ),
        buildOption(
          '1x2',
          'away',
          `Gana ${match.awayTeam} (ML)`,
          'Visitante · ML',
          0,
          modelStats.mlAway,
          0,
          mktStats.mlAway,
          1.042,
          'nhl-ml-away',
          realMoneyline?.away
        ),
      ],
      handicap: {
        homeLine,
        label: 'Puck Line',
        options: [
          buildOption(
            'asian-handicap',
            'ah_home',
            `${match.homeTeam} ${fmtLine(homeLine)}`,
            `Local ${fmtLine(homeLine)}`,
            homeLine,
            modelStats.plHome,
            modelStats.plPush,
            mktStats.plHome / plNonPushMkt,
            1.042,
            'nhl-pl-home',
            realSpread?.homeOdds
          ),
          buildOption(
            'asian-handicap',
            'ah_away',
            `${match.awayTeam} ${fmtLine(awayLine)}`,
            `Visit. ${fmtLine(awayLine)}`,
            awayLine,
            modelStats.plAway,
            modelStats.plPush,
            mktStats.plAway / plNonPushMkt,
            1.042,
            'nhl-pl-away',
            realSpread?.awayOdds
          ),
        ],
      },
    };
  }

  // NBA & NFL / NCAAF: Calibrated Normal Margin Distribution
  const isCollegeFootball =
    match.sport === 'football' &&
    typeof match.league === 'string' &&
    /ncaa|college/i.test(match.league);

  const evaluateSingleMarginModel = (
    m: Exclude<ModelType, 'ensemble'>,
    spreadHomeLine: number
  ) => {
    const eloCal = calibrateRatesWithElo(
      match.homeLambda,
      match.awayLambda,
      match.homeElo,
      match.awayElo,
      match.sport
    );
    const mlParams =
      m === 'ml-gbdt'
        ? computeMlGbdtParameters(
            eloCal.calHome,
            eloCal.calAway,
            match.homeElo,
            match.awayElo,
            match.mlFeatures,
            match.sport
          )
        : null;

    const hMean =
      m === 'bivariate-poisson-xg-elo'
        ? eloCal.calHome
        : m === 'ml-gbdt'
          ? mlParams!.adjHomeLambda
          : match.homeLambda * 0.55 + eloCal.calHome * 0.45;
    const aMean =
      m === 'bivariate-poisson-xg-elo'
        ? eloCal.calAway
        : m === 'ml-gbdt'
          ? mlParams!.adjAwayLambda
          : match.awayLambda * 0.55 + eloCal.calAway * 0.45;

    const muMargin = hMean - aMean;
    // Empirical margin SDs: Moneyline conversion curves (NBA ~11.4, NFL ~10.8, NCAAF ~13.4)
    // and full-game spread cover SDs (NBA ~12.2, NFL ~13.0, NCAAF ~14.8)
    const baseMlSd = match.sport === 'nba' ? 11.4 : isCollegeFootball ? 13.4 : 10.8;
    const baseSpreadSd = match.sport === 'nba' ? 12.2 : isCollegeFootball ? 14.8 : 13.0;
    const dispFactor =
      m === 'negative-binomial'
        ? 1.035
        : m === 'ml-gbdt'
          ? 1 + (mlParams!.tailAlpha - 0.05) * 0.12
          : 1.0;
    const mlSd = baseMlSd * dispFactor;
    const spreadSd = baseSpreadSd * dispFactor;

    const rawHomeWin = Math.min(0.97, Math.max(0.03, 1 - normalCdf((0 - muMargin) / mlSd)));
    const rawAwayWin = 1 - rawHomeWin;

    const isIntSpread = Math.abs(spreadHomeLine - Math.round(spreadHomeLine)) < 1e-6;
    let spHome: number;
    let spAway: number;
    let pushProb = 0;

    if (isIntSpread) {
      spHome = 1 - normalCdf((-spreadHomeLine + 0.5 - muMargin) / spreadSd);
      spAway = normalCdf((-spreadHomeLine - 0.5 - muMargin) / spreadSd);
      pushProb = Math.max(0, 1 - spHome - spAway);
    } else {
      spHome = Math.min(0.97, Math.max(0.03, 1 - normalCdf((-spreadHomeLine - muMargin) / spreadSd)));
      spAway = 1 - spHome;
    }

    return {
      mlHome: rawHomeWin,
      mlAway: rawAwayWin,
      spHome,
      spAway,
      spPush: pushProb,
    };
  };

  const defaultMargin = match.homeLambda - match.awayLambda;
  const derivedSpread = Math.round(-defaultMargin * 2) / 2;
  const homeLine =
    realSpread && Number.isFinite(realSpread.homeLine)
      ? realSpread.homeLine
      : Math.abs(derivedSpread) < 0.25
        ? -1.5
        : derivedSpread;
  const awayLine = homeLine === 0 ? 0 : -homeLine;

  const evaluateMarginModel = (m: ModelType, spreadHomeLine: number) => {
    if (m !== 'ensemble') {
      return evaluateSingleMarginModel(m, spreadHomeLine);
    }
    const w = getEnsembleWeights(match.sport);
    const rBiv = evaluateSingleMarginModel('bivariate-poisson-xg-elo', spreadHomeLine);
    const rDc = evaluateSingleMarginModel('dixon-coles', spreadHomeLine);
    const rNb = evaluateSingleMarginModel('negative-binomial', spreadHomeLine);
    const rMl = evaluateSingleMarginModel('ml-gbdt', spreadHomeLine);
    return {
      mlHome: rBiv.mlHome * w.biv + rDc.mlHome * w.dc + rNb.mlHome * w.nb + rMl.mlHome * w.ml,
      mlAway: rBiv.mlAway * w.biv + rDc.mlAway * w.dc + rNb.mlAway * w.nb + rMl.mlAway * w.ml,
      spHome: rBiv.spHome * w.biv + rDc.spHome * w.dc + rNb.spHome * w.nb + rMl.spHome * w.ml,
      spAway: rBiv.spAway * w.biv + rDc.spAway * w.dc + rNb.spAway * w.nb + rMl.spAway * w.ml,
      spPush: rBiv.spPush * w.biv + rDc.spPush * w.dc + rNb.spPush * w.nb + rMl.spPush * w.ml,
    };
  };

  const modelStats = evaluateMarginModel(modelType, homeLine);
  const mktStats = evaluateSingleMarginModel('bivariate-poisson-xg-elo', homeLine);
  const spNonPushMkt = Math.max(0.1, mktStats.spHome + mktStats.spAway);

  return {
    moneyline: [
      buildOption(
        '1x2',
        'home',
        `Gana ${match.homeTeam} (ML)`,
        'Local · ML',
        0,
        modelStats.mlHome,
        0,
        mktStats.mlHome,
        1.044,
        `${match.sport}-ml-home`,
        realMoneyline?.home
      ),
      buildOption(
        '1x2',
        'away',
        `Gana ${match.awayTeam} (ML)`,
        'Visitante · ML',
        0,
        modelStats.mlAway,
        0,
        mktStats.mlAway,
        1.044,
        `${match.sport}-ml-away`,
        realMoneyline?.away
      ),
    ],
    handicap: {
      homeLine,
      label: 'Spread',
      options: [
        buildOption(
          'asian-handicap',
          'ah_home',
          `${match.homeTeam} ${fmtLine(homeLine)}`,
          `Local ${fmtLine(homeLine)}`,
          homeLine,
          modelStats.spHome,
          modelStats.spPush,
          mktStats.spHome / spNonPushMkt,
          1.045,
          `${match.sport}-sp-home`,
          realSpread?.homeOdds
        ),
        buildOption(
          'asian-handicap',
          'ah_away',
          `${match.awayTeam} ${fmtLine(awayLine)}`,
          `Visit. ${fmtLine(awayLine)}`,
          awayLine,
          modelStats.spAway,
          modelStats.spPush,
          mktStats.spAway / spNonPushMkt,
          1.045,
          `${match.sport}-sp-away`,
          realSpread?.awayOdds
        ),
      ],
    },
  };
}

export interface SoccerAltTotalLine {
  line: number;
  overProb: number;
  underProb: number;
  pushProb?: number;
  fairOverOdds: number;
  fairUnderOdds: number;
  isOfficialLine: boolean;
  bookmaker?: string;
  realOverOdds?: number;
  realUnderOdds?: number;
  liveOverOutcome?: 'won' | 'lost';
  liveUnderOutcome?: 'won' | 'lost';
}

/**
 * Computes exact Over/Under probabilities and fair odds across standard soccer
 * totals lines (0.5, 1.5, 2.5, 3.5, 4.5) from the active bivariate goal matrix.
 */
export function computeSoccerAlternativeTotals(
  match: LiveMatch,
  modelType: ModelType,
  targetLines: number[] = [0.5, 1.5, 2.5, 3.5, 4.5]
): SoccerAltTotalLine[] {
  return computeAlternativeTotals(match, modelType, targetLines);
}

/**
 * Computes Over/Under alternative totals ladder for any sport:
 * - Soccer: 0.5, 1.5, 2.5, 3.5, 4.5
 * - NHL: 4.5, 5.5, 6.5, 7.5 (+ official integer line if 5.0/6.0)
 * - NBA: 5 lines in ±5 pt steps centered around the official total
 * - NFL/NCAAF: 5 lines in ±3.5 pt steps centered around the official total
 */
export function computeAlternativeTotals(
  match: LiveMatch,
  modelType: ModelType,
  customTargetLines?: number[]
): SoccerAltTotalLine[] {
  let targetLines: number[];
  if (customTargetLines && customTargetLines.length > 0) {
    targetLines = customTargetLines;
  } else if (match.sport === 'soccer') {
    targetLines = [0.5, 1.5, 2.5, 3.5, 4.5];
  } else if (match.sport === 'nhl') {
    const baseSet = new Set<number>([4.5, 5.5, 6.5, 7.5]);
    const officialLine = match.lines[0]?.line;
    if (officialLine !== undefined && officialLine >= 4 && officialLine <= 8.5) {
      baseSet.add(officialLine);
    }
    targetLines = Array.from(baseSet).sort((a, b) => a - b);
  } else {
    const baseLine =
      match.lines[0]?.line ?? Math.round(match.homeLambda + match.awayLambda) + 0.5;
    const step = match.sport === 'nba' ? 5 : 3.5;
    targetLines = [-2, -1, 0, 1, 2]
      .map((mult) => Math.round((baseLine + mult * step) * 2) / 2)
      .filter((val) => val > 5);
  }

  // Exact discrete matrix for Soccer & NHL
  if (match.sport === 'soccer' || match.sport === 'nhl') {
    const grid = computeFullDiscreteGrid(
      match.homeLambda,
      match.awayLambda,
      match.rho,
      match.alpha,
      match.bivariateCov,
      match.homeElo,
      match.awayElo,
      match.mlFeatures,
      modelType,
      match.sport
    );

    const totalDist: number[] = [];
    for (let h = 0; h < grid.length; h++) {
      for (let a = 0; a < grid[h].length; a++) {
        const k = h + a;
        totalDist[k] = (totalDist[k] ?? 0) + grid[h][a];
      }
    }

    return targetLines.map((line) => {
      let overProb = 0;
      let underProb = 0;
      let pushProb = 0;
      for (let k = 0; k < totalDist.length; k++) {
        const p = totalDist[k] ?? 0;
        if (Math.abs(k - line) < 1e-6) pushProb += p;
        else if (k > line) overProb += p;
        else underProb += p;
      }
      const nonPush = overProb + underProb;
      const effOver = nonPush > 0.005 ? overProb / nonPush : overProb;
      const effUnder = nonPush > 0.005 ? underProb / nonPush : underProb;
      const official = match.lines.find((l) => Math.abs(l.line - line) < 0.01);

      return {
        line,
        overProb,
        underProb,
        pushProb,
        fairOverOdds: effOver > 0.005 ? 1 / effOver : 99,
        fairUnderOdds: effUnder > 0.005 ? 1 / effUnder : 99,
        isOfficialLine: Boolean(official),
        bookmaker: official?.bookmaker,
        realOverOdds: official?.overOdds,
        realUnderOdds: official?.underOdds,
        liveOverOutcome: getLiveTotalsOutcome(match, 'over', line),
        liveUnderOutcome: getLiveTotalsOutcome(match, 'under', line),
      };
    });
  }

  // Continuous calibrated distribution for NBA & NFL/NCAAF
  return targetLines.map((line) => {
    const dist = computeTotalsDistribution(
      match.homeLambda,
      match.awayLambda,
      line,
      match.rho,
      modelType,
      match.sport,
      match.alpha,
      match.mlFeatures,
      match.bivariateCov,
      match.homeElo,
      match.awayElo,
      match.league
    );
    const nonPush = dist.overProb + dist.underProb;
    const effOver = nonPush > 0.005 ? dist.overProb / nonPush : dist.overProb;
    const effUnder = nonPush > 0.005 ? dist.underProb / nonPush : dist.underProb;
    const official = match.lines.find((l) => Math.abs(l.line - line) < 0.01);

    return {
      line,
      overProb: dist.overProb,
      underProb: dist.underProb,
      pushProb: dist.pushProb,
      fairOverOdds: effOver > 0.005 ? 1 / effOver : 99,
      fairUnderOdds: effUnder > 0.005 ? 1 / effUnder : 99,
      isOfficialLine: Boolean(official),
      bookmaker: official?.bookmaker,
      realOverOdds: official?.overOdds,
      realUnderOdds: official?.underOdds,
      liveOverOutcome: getLiveTotalsOutcome(match, 'over', line),
      liveUnderOutcome: getLiveTotalsOutcome(match, 'under', line),
    };
  });
}
