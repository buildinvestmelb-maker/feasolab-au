import type { AustralianState } from '../engine/types';

export interface SiteLocation {
  address?: string;
  lga?: string;
  state: AustralianState;
  lat?: number;
  lng?: number;
  mgaZone?: number;
  mgaEpsg?: string;
}

export interface SiteGeometry {
  parcelId?: string;
  grossAreaSqm?: number;
  netDevelopableAreaSqm?: number;
}

export interface SiteEarthworks {
  cutVolumeM3?: number;
  fillVolumeM3?: number;
  netBalanceM3?: number;
  finishedFloorLevelAHD?: number;
  updatedByApp?: string;
}

export interface SiteMassing {
  lotYield?: number;
  dwellingYield?: number;
  grossFloorAreaSqm?: number;
  netSaleableAreaSqm?: number;
  siteCoveragePct?: number;
  maxHeightM?: number;
  storeys?: number;
  carBays?: number;
  zoningCode?: string;
}

export interface SiteEnvironment {
  bushfireAttackLevel?:
    | 'BAL-LOW'
    | 'BAL-12.5'
    | 'BAL-19'
    | 'BAL-29'
    | 'BAL-40'
    | 'BAL-FZ';
  floodOverlay?: boolean;
  acousticUpgradeRequired?: boolean;
}

export interface SiteFeasibility {
  grossRealisationAud?: number;
  totalDevelopmentCostAud?: number;
  constructionCostPerSqmAud?: number;
  residualLandValueAud?: number;
  devMarginPct?: number;
  equityIrrPct?: number | null;
}

export interface SiteProject {
  projectId: string;
  name: string;
  updatedAt?: string;
  location?: SiteLocation;
  geometry?: SiteGeometry;
  earthworks?: SiteEarthworks;
  massing?: SiteMassing;
  environment?: SiteEnvironment;
  feasibility?: SiteFeasibility;
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object
    ? T[K] extends Array<unknown>
      ? T[K]
      : DeepPartial<T[K]>
    : T[K];
};

export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

export type CompanionAppId =
  | 'cutsheet-au'
  | 'homelab-au'
  | 'formgen-au'
  | 'enviro-sim-au'
  | 'property-ai-academy'
  | 'charter'
  | 'mail';

export type ChildToHostMessage =
  | { type: 'APP_READY'; appId?: string; version?: string }
  | { type: 'APP_FOCUS'; appId?: string }
  | {
      type: 'OPEN_APP';
      appId?: string;
      targetAppId?: string;
      sourceAppId?: string;
      payload?: Record<string, unknown>;
    }
  | {
      type: 'PROJECT_PATCH';
      patch: DeepPartial<SiteProject>;
      sourceAppId?: string;
    }
  | {
      type: 'NOTIFY';
      level?: ToastLevel;
      title: string;
      message?: string;
    }
  | {
      type: 'REQUEST_AUTH';
      appId: 'feasolab-au';
      reason?: string;
    }
  | {
      type: 'APP_ACTIVITY';
      appId: 'feasolab-au';
      event: string;
      target?: string;
      meta?: Record<string, string | number | boolean>;
    };

export type HostToChildMessage =
  | {
      type: 'OS_INIT';
      theme?: 'dark' | 'light';
      project?: SiteProject;
      active: boolean;
      appId?: string;
      windowId?: string;
      payload?: Record<string, unknown>;
    }
  | { type: 'OS_PAYLOAD'; payload: Record<string, unknown> }
  | {
      type: 'OS_PROJECT_SYNC';
      project: SiteProject;
      sourceAppId?: string;
      updatedAt?: string;
    }
  | {
      type: 'OS_RENDER_STATE';
      active: boolean;
      reason?: 'focus' | 'blur' | 'minimize' | 'restore' | 'init';
    }
  | {
      type: 'OS_THEME_SYNC';
      theme: 'dark' | 'light';
    }
  | {
      type: 'OS_AUTH_HANDOFF';
      handoffCode: string;
    };
