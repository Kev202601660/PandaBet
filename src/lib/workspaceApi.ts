import type {
  AlertSettings,
  BankrollConfig,
  BetRecord,
  BetStatus,
  ModelType,
  ParlayLeg,
} from '../types/quant.ts';

export interface WorkspaceDbResponse {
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

export async function fetchWorkspaceDb(): Promise<WorkspaceDbResponse> {
  const res = await fetch('/api/db/workspace', { cache: 'no-store' });
  if (!res.ok) {
    return { enabled: false, bets: [], parlayLegs: [], settings: null };
  }
  return (await res.json()) as WorkspaceDbResponse;
}

export async function bootstrapWorkspaceDb(payload: {
  bets: BetRecord[];
  parlayLegs: ParlayLeg[];
  theme: 'dark' | 'light';
  activeModel: ModelType;
  bankrollConfig: BankrollConfig;
  alertSettings: AlertSettings;
}): Promise<void> {
  await fetch('/api/db/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function saveBetToDb(bet: BetRecord): Promise<void> {
  await fetch('/api/db/bets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bet),
  });
}

export async function settleBetInDb(
  betId: string,
  update: {
    status: Exclude<BetStatus, 'pending'>;
    pnl: number;
    closingOdds?: number;
    finalScore?: string;
  }
): Promise<void> {
  await fetch(`/api/db/bets/${encodeURIComponent(betId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(update),
  });
}

export async function settleBetsBatchInDb(
  updates: Array<{
    betId: string;
    status: Exclude<BetStatus, 'pending'>;
    pnl: number;
    closingOdds?: number;
    finalScore?: string;
  }>
): Promise<void> {
  await fetch('/api/db/bets/settle-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updates }),
  });
}

export async function deleteBetFromDb(betId: string): Promise<void> {
  await fetch(`/api/db/bets/${encodeURIComponent(betId)}`, {
    method: 'DELETE',
  });
}

export async function saveSettingsToDb(settings: {
  theme: 'dark' | 'light';
  activeModel: ModelType;
  bankrollConfig: BankrollConfig;
  alertSettings: AlertSettings;
}): Promise<void> {
  await fetch('/api/db/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
}

export async function saveParlayLegsToDb(legs: ParlayLeg[]): Promise<void> {
  await fetch('/api/db/parlay', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ legs }),
  });
}
