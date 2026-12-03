export {
  AUSTRALIAN_STATES,
  CURRENT_PROTOCOL_VERSION,
  OPEN_APP_TARGET_IDS,
  type AppActivityMessageV2,
  type AppFocusMessageV2,
  type AppReadyMessageV2,
  type AustralianState,
  type BushfireAttackLevel,
  type ChildToHostMessageV2,
  type HostToChildMessageV2,
  type LabAppId,
  type NotifyMessageV2,
  type OpenAppMessageV2,
  type OpenAppTargetId,
  type OsAuthHandoffMessageV2,
  type OsAuthSignOutMessageV2,
  type OsInitMessageV2,
  type OsPatchRejectedMessageV2,
  type OsProjectSyncMessageV2,
  type OsRenderStateMessageV2,
  type OsThemeSyncMessageV2,
  type ProjectFeasibility,
  type ProjectPatchForWriter,
  type ProjectPatchMessageV2,
  type ProjectV2,
  type RequestAuthMessageV2,
  type ThemeMode,
  type ToastLevel,
} from '@development-awareness/lab-contract';

import type {
  ChildToHostMessageV2,
  OpenAppTargetId,
} from '@development-awareness/lab-contract';

export type CompanionAppId = OpenAppTargetId;
export type FeasoOutboundMessage = ChildToHostMessageV2<'feasolab-au'>;
