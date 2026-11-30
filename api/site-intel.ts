interface ApiReq {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface ApiRes {
  status: (code: number) => ApiRes;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

type AustralianState = 'NSW' | 'VIC' | 'QLD' | 'WA' | 'SA' | 'TAS' | 'ACT' | 'NT';
const VALID_STATES = new Set<AustralianState>(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT']);

interface RawGeoJson {
  features?: Array<{
    properties?: Record<string, unknown>;
    geometry?: { type?: string; coordinates?: unknown };
  }>;
}

function firstParam(val: string | string[] | undefined): string {
  return (Array.isArray(val) ? val[0] : val ?? '').trim();
}

function detectAuState(lat: number, lng: number): AustralianState {
  if (lat >= -35.95 && lat <= -35.1 && lng >= 148.75 && lng <= 149.45) return 'ACT';
  if (lat < -39.2 && lng >= 143.5 && lng <= 149.0) return 'TAS';
  if (lng < 129.0) return 'WA';
  if (lng >= 129.0 && lng < 138.0) return lat >= -26.0 ? 'NT' : 'SA';
  if (lng >= 138.0 && lng < 141.0) return lat >= -26.0 ? 'QLD' : 'SA';
  if (lat > -29.0) return 'QLD';
  if (lat < -36.5 && lng >= 141.0 && lng < 150.0) return 'VIC';
  return 'NSW';
}

function ringAreaSqm(ring: number[][]): number {
  if (ring.length < 4) return 0;
  let meanLat = 0;
  for (const pt of ring) meanLat += pt[1] ?? 0;
  meanLat /= ring.length;
  const mPerDegLat = 111132.92;
  const mPerDegLng = 111319.49 * Math.cos((meanLat * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const x1 = (ring[i][0] ?? 0) * mPerDegLng;
    const y1 = (ring[i][1] ?? 0) * mPerDegLat;
    const x2 = (ring[i + 1][0] ?? 0) * mPerDegLng;
    const y2 = (ring[i + 1][1] ?? 0) * mPerDegLat;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.round(Math.abs(sum) * 0.5);
}

function extractPrimaryRing(geometry: { type?: string; coordinates?: unknown } | undefined): number[][] | null {
  if (!geometry) return null;
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
    const outer = geometry.coordinates[0];
    return Array.isArray(outer) && outer.length >= 4 ? (outer as number[][]) : null;
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    let best: number[][] | null = null;
    let bestArea = -1;
    for (const poly of geometry.coordinates) {
      if (!Array.isArray(poly) || !Array.isArray(poly[0])) continue;
      const ring = poly[0] as number[][];
      const a = ringAreaSqm(ring);
      if (a > bestArea) {
        bestArea = a;
        best = ring;
      }
    }
    return best;
  }
  return null;
}

function cleanStr(v: unknown): string {
  if (typeof v === 'string') return v.trim().replace(/\s+/g, ' ');
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 6500): Promise<T | null> {
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: 'application/json, application/geo+json',
        'user-agent': 'FeasoLabDA/2.0 (+https://github.com/buildinvestmelb-maker/feasolab-au)',
      },
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

async function queryArcgis(baseUrl: string, lat: number, lng: number, extra: string) {
  const geomPt = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
  const pt = await fetchJsonSafe<RawGeoJson>(
    `${baseUrl}?geometry=${geomPt}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&${extra}&returnGeometry=true&outSR=4326&f=geojson`,
  );
  if (pt?.features && pt.features.length > 0) return pt.features;

  const d = 0.00025;
  const geomEnv = encodeURIComponent(
    JSON.stringify({
      xmin: Number((lng - d).toFixed(6)),
      ymin: Number((lat - d).toFixed(6)),
      xmax: Number((lng + d).toFixed(6)),
      ymax: Number((lat + d).toFixed(6)),
      spatialReference: { wkid: 4326 },
    }),
  );
  const env = await fetchJsonSafe<RawGeoJson>(
    `${baseUrl}?geometry=${geomEnv}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&${extra}&returnGeometry=true&outSR=4326&resultRecordCount=4&f=geojson`,
  );
  return env?.features ?? [];
}

/**
 * Vercel Serverless 8-State Australian Cadastre & Address Intelligence Proxy (/api/site-intel).
 * Allowlisted strictly to official Australian Government GIS endpoints + OpenStreetMap AU geocoding.
 * Zero SSRF, zero secrets, 6.5s upstream timeout with clean fallback.
 */
export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=21600');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const addressQuery = firstParam(req.query?.address);
  let lat = Number(firstParam(req.query?.lat));
  let lng = Number(firstParam(req.query?.lng));
  const requestedState = firstParam(req.query?.state).toUpperCase();
  let resolvedAddress = addressQuery;
  let resolvedLga = '';

  // 1. Geocode AU street address if lat/lng not provided
  if ((!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0) && addressQuery.length >= 4) {
    const q = encodeURIComponent(addressQuery.toLowerCase().includes('australia') ? addressQuery : `${addressQuery}, Australia`);
    const geo = await fetchJsonSafe<
      Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        address?: { suburb?: string; city?: string; municipality?: string; county?: string };
      }>
    >(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=au&addressdetails=1&limit=1&q=${q}`);
    if (geo && geo[0]?.lat && geo[0]?.lon) {
      lat = Number(geo[0].lat);
      lng = Number(geo[0].lon);
      resolvedAddress = geo[0].display_name || addressQuery;
      resolvedLga =
        geo[0].address?.municipality ||
        geo[0].address?.county ||
        geo[0].address?.city ||
        geo[0].address?.suburb ||
        '';
    }
  }

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -44.5 ||
    lat > -9.0 ||
    lng < 112.0 ||
    lng > 155.0
  ) {
    res.status(200).json({
      matched: false,
      provenance: 'calibrated-lookup',
      message:
        'Could not geocode that address right now. Confirm street number, suburb and state, or enter coordinates inside Australia.',
    });
    return;
  }

  const state: AustralianState = VALID_STATES.has(requestedState as AustralianState)
    ? (requestedState as AustralianState)
    : detectAuState(lat, lng);

  try {
    if (state === 'VIC') {
      const cql = encodeURIComponent(`INTERSECTS(geom,SRID=4326;POINT(${lng} ${lat}))`);
      let data = await fetchJsonSafe<RawGeoJson>(
        `https://opendata.maps.vic.gov.au/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=open-data-platform:v_parcel_mp&outputFormat=application/json&srsName=EPSG:4326&cql_filter=${cql}&count=4`,
      );
      if (!data?.features?.length) {
        const d = 0.00022;
        const bboxCql = encodeURIComponent(
          `BBOX(geom,${(lng - d).toFixed(6)},${(lat - d).toFixed(6)},${(lng + d).toFixed(6)},${(lat + d).toFixed(6)},'EPSG:4326')`,
        );
        data = await fetchJsonSafe<RawGeoJson>(
          `https://opendata.maps.vic.gov.au/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=open-data-platform:v_parcel_mp&outputFormat=application/json&srsName=EPSG:4326&cql_filter=${bboxCql}&count=5`,
        );
      }
      const chosen =
        data?.features?.find((f) => cleanStr(f.properties?.parcel_road).toUpperCase() !== 'Y') ??
        data?.features?.[0];
      const ring = extractPrimaryRing(chosen?.geometry);
      if (chosen && ring) {
        const p = chosen.properties ?? {};
        const parcelId =
          cleanStr(p.parcel_spi) ||
          `${cleanStr(p.parcel_lot_number)}\\${cleanStr(p.parcel_plan_number)}` ||
          'VIC Titled Parcel';
        res.status(200).json({
          matched: true,
          state,
          authority: 'Land Use Victoria (Vicmap Property WFS)',
          parcelId,
          address: resolvedAddress,
          lga: resolvedLga,
          tenure: 'Vicmap Titled Parcel',
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    if (state === 'NSW') {
      const feats = await queryArcgis(
        'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/MapServer/8/query',
        lat,
        lng,
        'outFields=*',
      );
      const feat = feats.find((f) => cleanStr(f.properties?.planlabel).length > 0) ?? feats[0];
      const ring = extractPrimaryRing(feat?.geometry);
      if (feat && ring) {
        const p = feat.properties ?? {};
        const parcelId =
          [cleanStr(p.lotnumber) ? `Lot ${cleanStr(p.lotnumber)}` : '', cleanStr(p.planlabel)]
            .filter(Boolean)
            .join(' ') || 'NSW Cadastre Lot';
        res.status(200).json({
          matched: true,
          state,
          authority: 'Spatial Services NSW (DCS)',
          parcelId,
          address: resolvedAddress,
          lga: resolvedLga,
          tenure: 'NSW Cadastre Lot',
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    if (state === 'QLD') {
      const feats = await queryArcgis(
        'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer/4/query',
        lat,
        lng,
        'outFields=lot,plan,lotplan,tenure,locality,parcel_typ',
      );
      const chosen =
        feats.find(
          (f) =>
            cleanStr(f.properties?.lotplan).length > 0 &&
            !cleanStr(f.properties?.parcel_typ).toLowerCase().includes('road'),
        ) ?? feats[0];
      const ring = extractPrimaryRing(chosen?.geometry);
      if (chosen && ring) {
        const p = chosen.properties ?? {};
        const parcelId =
          cleanStr(p.lot) && cleanStr(p.plan)
            ? `Lot ${cleanStr(p.lot)} ${cleanStr(p.plan)}`
            : cleanStr(p.lotplan) || 'QLD DCDB Parcel';
        res.status(200).json({
          matched: true,
          state,
          authority: 'Queensland Dept of Resources (DCDB)',
          parcelId,
          address: resolvedAddress || `${cleanStr(p.locality)} QLD`,
          lga: resolvedLga,
          tenure: cleanStr(p.tenure) || 'QLD Land Parcel',
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    if (state === 'WA') {
      const feats = await queryArcgis(
        'https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Property_and_Planning/MapServer/2/query',
        lat,
        lng,
        'outFields=*',
      );
      const ring = extractPrimaryRing(feats[0]?.geometry);
      if (feats[0] && ring) {
        const oid = cleanStr(feats[0].properties?.objectid) || cleanStr(feats[0].properties?.OBJECTID);
        res.status(200).json({
          matched: true,
          state,
          authority: 'Landgate Western Australia (SLIP)',
          parcelId: oid ? `WA SLIP #${oid}` : 'WA Landgate Parcel',
          address: resolvedAddress,
          lga: resolvedLga,
          tenure: 'WA Cadastre Lot',
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    if (state === 'TAS') {
      const feats = await queryArcgis(
        'https://services.thelist.tas.gov.au/arcgis/rest/services/Public/CadastreParcels/MapServer/0/query',
        lat,
        lng,
        'outFields=VOLUME,FOLIO,PID,TENURE_TY',
      );
      const ring = extractPrimaryRing(feats[0]?.geometry);
      if (feats[0] && ring) {
        const p = feats[0].properties ?? {};
        res.status(200).json({
          matched: true,
          state,
          authority: 'Land Tasmania (theLIST)',
          parcelId: cleanStr(p.VOLUME) ? `CT ${cleanStr(p.VOLUME)}/${cleanStr(p.FOLIO)}` : 'TAS Parcel',
          address: resolvedAddress,
          lga: resolvedLga,
          tenure: cleanStr(p.TENURE_TY) || 'TAS Cadastre',
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    if (state === 'ACT') {
      const feats = await queryArcgis(
        'https://services1.arcgis.com/E5n4f1VY84i0xSjy/arcgis/rest/services/ACTGOV_BLOCKS/FeatureServer/0/query',
        lat,
        lng,
        `where=${encodeURIComponent("CURRENT_LIFECYCLE_STAGE='REGISTERED'")}&outFields=*`,
      );
      const ring = extractPrimaryRing(feats[0]?.geometry);
      if (feats[0] && ring) {
        const p = feats[0].properties ?? {};
        res.status(200).json({
          matched: true,
          state,
          authority: 'ACT Government (ACTmapi)',
          parcelId: `Block ${cleanStr(p.BLOCK_NUMBER)} Sec ${cleanStr(p.SECTION_NUMBER)} ${cleanStr(p.DIVISION_NAME)}`.trim(),
          address: cleanStr(p.ADDRESSES) || resolvedAddress,
          lga: 'ACT Territory Planning Authority',
          tenure: 'ACT Crown Lease Block',
          zoneCode: cleanStr(p.LAND_USE_POLICY_ZONES),
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    if (state === 'NT') {
      const feats = await queryArcgis(
        'https://gis-d.nt.gov.au/arcgis/rest/services/NT_CADASTRE/MapServer/0/query',
        lat,
        lng,
        'outFields=*',
      );
      const ring = extractPrimaryRing(feats[0]?.geometry);
      if (feats[0] && ring) {
        const p = feats[0].properties ?? {};
        res.status(200).json({
          matched: true,
          state,
          authority: 'NT DEPWS Cadastre',
          parcelId: cleanStr(p.LAISKEY) ? `NT LAIS ${cleanStr(p.LAISKEY)}` : 'NT Cadastre Parcel',
          address: cleanStr(p.PARCEL_ADDRESS) || resolvedAddress,
          lga: resolvedLga,
          tenure: cleanStr(p.PARCEL_TYPE) || 'NT Cadastre Lot',
          areaSqm: ringAreaSqm(ring),
          lat,
          lng,
          provenance: 'live-state-cadastre',
        });
        return;
      }
    }

    // SA or unmatched parcel fallback returning geocoded coordinates cleanly
    res.status(200).json({
      matched: false,
      state,
      address: resolvedAddress,
      lga: resolvedLga,
      lat,
      lng,
      provenance: 'calibrated-lookup',
      message:
        state === 'SA'
          ? 'Geocoded SA location cleanly. SA vector title area requires PlanSA / CutSheet.lab manual trace — enter site area directly or open CutSheet.lab.'
          : `Geocoded ${state} location cleanly, but no registered parcel polygon intersected that exact point. Try clicking directly inside the lot in CutSheet.lab.`,
    });
  } catch {
    res.status(200).json({
      matched: false,
      state,
      address: resolvedAddress,
      lga: resolvedLga,
      lat,
      lng,
      provenance: 'calibrated-lookup',
      message: `${state} government cadastre service is temporarily slow. Local calibrated planning envelope remains active.`,
    });
  }
}
