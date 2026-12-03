import {
  CURRENT_PROTOCOL_MAJOR,
  CURRENT_PROTOCOL_VERSION,
  PREVIOUS_PROTOCOL_MAJOR,
  createProjectPatchMessage,
  logUnsupportedProtocolError,
  projectV1ToV2,
  validateChildToHostMessage,
  validateHostToChildMessage,
  validateProjectPatchV2,
  validateProtocolVersion,
  type HostToChildMessageV2,
  type OsPatchRejectedMessageV2,
  type ProjectFeasibility,
  type ProjectPatchForWriter,
  type ProjectPatchMessageV2,
  type ProjectV2,
  type ThemeMode,
} from '@development-awareness/lab-contract';
import type { CashflowResult, FeasibilityInputs } from '../engine/types';

export const APP_ID = 'feasolab-au' as const;
export const APP_VERSION = '1.0.0' as const;

/**
 * Controls whether Feaso.lab automatically pushes `feasibility`-only PROJECT_PATCH updates
 * when local GFA, storeys, or state diverge from the active Lab Computer project.
 *
 * - `false` (Option B, active per Artur's DA-17 decision): Pause automatic `PROJECT_PATCH`
 *   while local GFA, storeys, or state differ from the project; show "Local what-if, not saved
 *   to the project" with "Reset to project" and an explicit "Push anyway" button, and resume
 *   normal pushing as soon as local values match the project again.
 * - `true`  (Option A): Continue automatic pushing while diverged.
 */
export const FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED = false;

export type NormalizedHostMessage =
  | {
      type: 'OS_INIT';
      protocolMajor: 1 | 2;
      theme: ThemeMode | null;
      project: ProjectV2 | null;
      active: boolean | null;
    }
  | {
      type: 'OS_PROJECT_SYNC';
      protocolMajor: 1 | 2;
      sourceAppId: string | null;
      project: ProjectV2 | null;
      revision: number | null;
    }
  | {
      type: 'OS_THEME_SYNC';
      protocolMajor: 1 | 2;
      theme: ThemeMode;
    }
  | {
      type: 'OS_AUTH_HANDOFF';
      protocolMajor: 1 | 2;
      handoffCode: string;
    }
  | {
      type: 'OS_AUTH_SIGN_OUT';
      protocolMajor: 1 | 2;
      appId: string | null;
    }
  | {
      type: 'OS_RENDER_STATE';
      protocolMajor: 1 | 2;
      active: boolean;
    }
  | {
      type: 'OS_PATCH_REJECTED';
      protocolMajor: 2;
      message: OsPatchRejectedMessageV2;
    };

export type InboundHostParseResult =
  | { ok: true; message: NormalizedHostMessage }
  | {
      ok: false;
      reason:
        | 'invalid_shape'
        | 'unsupported_protocol_version'
        | 'removed_message_type'
        | 'validation_failed'
        | 'unknown_message_type';
      logLine?: string;
    };

function parseTheme(value: unknown): ThemeMode | null {
  return value === 'dark' || value === 'light' ? value : null;
}

function parseHandoffCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 32 || trimmed.length > 128 || /\s/.test(trimmed)) return null;
  return trimmed;
}

function normalizeLegacyOrV2Project(raw: unknown): ProjectV2 | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v2Check = validateHostToChildMessage(
    {
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      type: 'OS_PROJECT_SYNC',
      sourceAppId: 'lab-os',
      revision: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      project: raw,
    },
    { appId: APP_ID },
  );
  if (v2Check.ok && v2Check.value.type === 'OS_PROJECT_SYNC') {
    return v2Check.value.project;
  }
  const migrated = projectV1ToV2(raw, {
    actorId: 'lab-os',
    source: 'feasolab-v1-host-compat',
  });
  return migrated.ok ? migrated.value : null;
}

function mapValidatedV2HostMessage(msg: HostToChildMessageV2): NormalizedHostMessage {
  switch (msg.type) {
    case 'OS_INIT':
      return {
        type: 'OS_INIT',
        protocolMajor: 2,
        theme: msg.theme,
        project: msg.project,
        active: msg.active,
      };
    case 'OS_PROJECT_SYNC':
      return {
        type: 'OS_PROJECT_SYNC',
        protocolMajor: 2,
        sourceAppId: msg.sourceAppId,
        project: msg.project,
        revision: msg.revision,
      };
    case 'OS_THEME_SYNC':
      return {
        type: 'OS_THEME_SYNC',
        protocolMajor: 2,
        theme: msg.theme,
      };
    case 'OS_AUTH_HANDOFF':
      return {
        type: 'OS_AUTH_HANDOFF',
        protocolMajor: 2,
        handoffCode: msg.handoffCode,
      };
    case 'OS_AUTH_SIGN_OUT':
      return {
        type: 'OS_AUTH_SIGN_OUT',
        protocolMajor: 2,
        appId: msg.appId,
      };
    case 'OS_RENDER_STATE':
      return {
        type: 'OS_RENDER_STATE',
        protocolMajor: 2,
        active: msg.active,
      };
    case 'OS_PATCH_REJECTED':
      return {
        type: 'OS_PATCH_REJECTED',
        protocolMajor: 2,
        message: msg,
      };
  }
}

function parseLegacyV1HostMessage(msg: Record<string, unknown>): InboundHostParseResult {
  switch (msg.type) {
    case 'OS_INIT': {
      const project = msg.project ? normalizeLegacyOrV2Project(msg.project) : null;
      return {
        ok: true,
        message: {
          type: 'OS_INIT',
          protocolMajor: 1,
          theme: parseTheme(msg.theme),
          project,
          active: typeof msg.active === 'boolean' ? msg.active : null,
        },
      };
    }
    case 'OS_PROJECT_SYNC': {
      const project = msg.project ? normalizeLegacyOrV2Project(msg.project) : null;
      return {
        ok: true,
        message: {
          type: 'OS_PROJECT_SYNC',
          protocolMajor: 1,
          sourceAppId: typeof msg.sourceAppId === 'string' ? msg.sourceAppId : null,
          project,
          revision:
            typeof msg.revision === 'number' && Number.isInteger(msg.revision)
              ? msg.revision
              : project?.identity.revision ?? null,
        },
      };
    }
    case 'OS_THEME_SYNC': {
      const theme = parseTheme(msg.theme);
      if (!theme) return { ok: false, reason: 'validation_failed' };
      return { ok: true, message: { type: 'OS_THEME_SYNC', protocolMajor: 1, theme } };
    }
    case 'OS_AUTH_HANDOFF': {
      const handoffCode = parseHandoffCode(msg.handoffCode);
      if (!handoffCode) return { ok: false, reason: 'validation_failed' };
      return { ok: true, message: { type: 'OS_AUTH_HANDOFF', protocolMajor: 1, handoffCode } };
    }
    case 'OS_AUTH_SIGN_OUT':
      return {
        ok: true,
        message: {
          type: 'OS_AUTH_SIGN_OUT',
          protocolMajor: 1,
          appId: typeof msg.appId === 'string' ? msg.appId : null,
        },
      };
    case 'OS_RENDER_STATE':
      if (typeof msg.active !== 'boolean') return { ok: false, reason: 'validation_failed' };
      return {
        ok: true,
        message: { type: 'OS_RENDER_STATE', protocolMajor: 1, active: msg.active },
      };
    default:
      return { ok: false, reason: 'unknown_message_type' };
  }
}

export function parseInboundHostMessage(
  raw: unknown,
  origin = 'unknown',
  logger: { error?: (line: string) => void; warn?: (line: string) => void } = console,
): InboundHostParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'invalid_shape' };
  }
  const msg = raw as Record<string, unknown>;
  const msgType = typeof msg.type === 'string' ? msg.type.trim() : '';
  if (!msgType) return { ok: false, reason: 'invalid_shape' };
  if (msgType === 'OS_PAYLOAD') return { ok: false, reason: 'removed_message_type' };

  if (msg.protocolVersion !== undefined) {
    const versionCheck = validateProtocolVersion(msg.protocolVersion, {
      appId: APP_ID,
      type: msgType,
      origin,
    });
    if (!versionCheck.ok) {
      const logLine = logUnsupportedProtocolError(versionCheck, logger);
      return { ok: false, reason: 'unsupported_protocol_version', logLine };
    }
    if (versionCheck.major === CURRENT_PROTOCOL_MAJOR) {
      const checked = validateHostToChildMessage(raw, { appId: APP_ID, origin });
      if (!checked.ok) {
        return {
          ok: false,
          reason:
            checked.reason === 'unknown_message_type'
              ? 'unknown_message_type'
              : 'validation_failed',
        };
      }
      return { ok: true, message: mapValidatedV2HostMessage(checked.value) };
    }
    if (versionCheck.major !== PREVIOUS_PROTOCOL_MAJOR) {
      const logLine = logUnsupportedProtocolError(
        { received: msg.protocolVersion, appId: APP_ID, type: msgType, origin },
        logger,
      );
      return { ok: false, reason: 'unsupported_protocol_version', logLine };
    }
  }

  return parseLegacyV1HostMessage(msg);
}

/**
 * Detects whether Feaso.lab's local GFA, storeys, or state diverge from the active
 * Lab Computer project. While diverged (and `FEASO_PUSH_FEASIBILITY_WHILE_DIVERGED` is false),
 * automatic feasibility patches are paused until reset or explicitly pushed via "Push anyway".
 */
export function getFeasoWhatIfDivergences(
  inputs: FeasibilityInputs,
  osProject: ProjectV2 | null,
): string[] {
  if (!osProject) return [];
  const diffs: string[] = [];
  const stage0 = inputs.stages[0];

  if (osProject.site.state && inputs.state !== osProject.site.state) {
    diffs.push(`state (${inputs.state} vs ${osProject.site.state})`);
  }
  if (
    osProject.design.storeys !== null &&
    Math.round(inputs.storeys) !== Math.round(osProject.design.storeys)
  ) {
    diffs.push(`storeys (${Math.round(inputs.storeys)} vs ${Math.round(osProject.design.storeys)})`);
  }
  if (
    stage0 &&
    osProject.design.gfaSqm !== null &&
    Math.abs(Math.round(stage0.gfaSqm) - Math.round(osProject.design.gfaSqm)) >= 1
  ) {
    diffs.push(`GFA (${Math.round(stage0.gfaSqm)} vs ${Math.round(osProject.design.gfaSqm)} m²)`);
  }

  return diffs;
}

export function isFeasoDivergedFromOsProject(
  inputs: FeasibilityInputs,
  osProject: ProjectV2 | null,
): boolean {
  return getFeasoWhatIfDivergences(inputs, osProject).length > 0;
}

/**
 * Extracts the strictly owned Schema v2 `feasibility` section values.
 * Per contract golden fixture (`bayside-midrise.v2.json`), `buildCostPerSqmAud` is
 * strictly `stages[0].constructionRatePerSqmAud` (the typed build rate), NEVER all-in
 * `result.costPerSqmGfaAud`. Omits `equityIrrPct` (not in Schema v2).
 */
export function buildFeasoSectionValues(
  inputs: FeasibilityInputs,
  result: CashflowResult,
  rlvAud: number,
): ProjectFeasibility {
  const stage0Rate = inputs.stages[0]?.constructionRatePerSqmAud;
  const buildCostPerSqmAud =
    typeof stage0Rate === 'number' && Number.isFinite(stage0Rate) && stage0Rate >= 0
      ? Math.round(stage0Rate)
      : null;

  const grvAud =
    Number.isFinite(result.grossRealisationAud) && result.grossRealisationAud >= 0
      ? Math.round(result.grossRealisationAud)
      : null;
  const tdcAud =
    Number.isFinite(result.totalDevelopmentCostAud) && result.totalDevelopmentCostAud >= 0
      ? Math.round(result.totalDevelopmentCostAud)
      : null;
  const rlv = Number.isFinite(rlvAud) ? Math.round(rlvAud) : null;
  const marginPct = Number.isFinite(result.devMarginPct)
    ? Number(result.devMarginPct.toFixed(2))
    : null;

  return {
    grvAud,
    tdcAud,
    buildCostPerSqmAud,
    rlvAud: rlv,
    marginPct,
  };
}

export function buildFeasoPatchMessage(params: {
  projectId: string;
  inputs: FeasibilityInputs;
  result: CashflowResult;
  rlvAud: number;
  baseRevision?: number;
  nowIso?: string;
}): ProjectPatchMessageV2<typeof APP_ID> | null {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const feasibility = buildFeasoSectionValues(params.inputs, params.result, params.rlvAud);

  const patch: ProjectPatchForWriter<typeof APP_ID> = {
    feasibility,
    provenance: {
      'feasibility.grvAud': {
        actorKind: 'app',
        actorId: APP_ID,
        at: nowIso,
        source: 'feasolab-au runCashflowModel().grossRealisationAud',
        confidence: 'verified',
      },
      'feasibility.tdcAud': {
        actorKind: 'app',
        actorId: APP_ID,
        at: nowIso,
        source: 'feasolab-au runCashflowModel().totalDevelopmentCostAud',
        confidence: 'verified',
      },
      'feasibility.buildCostPerSqmAud': {
        actorKind: 'person',
        actorId: APP_ID,
        at: nowIso,
        source: 'feasolab-au stages[0].constructionRatePerSqmAud',
        confidence: 'verified',
      },
      'feasibility.rlvAud': {
        actorKind: 'app',
        actorId: APP_ID,
        at: nowIso,
        source: 'feasolab-au solveResidualLandValue().rlvAud',
        confidence: 'verified',
      },
      'feasibility.marginPct': {
        actorKind: 'app',
        actorId: APP_ID,
        at: nowIso,
        source: 'feasolab-au runCashflowModel().devMarginPct',
        confidence: 'verified',
      },
    },
  };

  const patchCheck = validateProjectPatchV2(patch, {
    writerId: APP_ID,
    strict: true,
  });
  if (!patchCheck.ok) return null;

  const message = createProjectPatchMessage({
    projectId: params.projectId,
    patch: patchCheck.value,
    ...(params.baseRevision !== undefined ? { baseRevision: params.baseRevision } : {}),
    sourceAppId: APP_ID,
  });

  const msgCheck = validateChildToHostMessage(message, { senderId: APP_ID });
  return msgCheck.ok && msgCheck.value.type === 'PROJECT_PATCH'
    ? (msgCheck.value as ProjectPatchMessageV2<typeof APP_ID>)
    : null;
}

export function formatPatchRejectedNotice(msg: OsPatchRejectedMessageV2): string {
  const paths = msg.rejectedPaths.length > 0 ? msg.rejectedPaths.join(', ') : 'feasibility';
  if (msg.reason === 'stale_revision') {
    return `Lab Computer updated the project to revision ${msg.revision} in another window. Re-synced revision; adjust an input to push again. Your local underwriting remains intact.`;
  }
  if (msg.reason === 'unauthorised_section') {
    return `Lab Computer declined a project update to ${paths} because Feaso.lab can only update the feasibility section. Your local underwriting remains intact.`;
  }
  return `Lab Computer could not apply the feasibility update (${paths}). Your local underwriting remains intact.`;
}
