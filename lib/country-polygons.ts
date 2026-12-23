import usBoundary from "./us-boundary.json";

/**
 * Offline country boundary checks for strict GPS verification (zero external geocoding cost).
 * Coordinates are [longitude, latitude] rings.
 * Coastlines are slightly buffered seaward (~0.1-0.15 deg) to avoid false blocks from
 * coastal cities or GPS drift while keeping land borders accurate against neighboring countries.
 */

type LonLat = [number, number];
type Ring = LonLat[];

type CountryGeometry = {
  polygons: Ring[];
};

const INDIA_MAINLAND_RING: Ring = [
  // Gujarat Kutch coast -> Pakistan land border -> Rajasthan -> Punjab -> J&K -> Ladakh
  [68.05, 23.6],
  [68.85, 24.45],
  [70.95, 24.7],
  [69.52, 26.95],
  [70.65, 28.05],
  [73.85, 29.95],
  [74.55, 31.65],
  [74.05, 33.45],
  [73.75, 34.8],
  [75.1, 36.85],
  [77.8, 35.5],
  [79.4, 34.2],
  [78.95, 32.5],
  [79.05, 31.4],
  // Uttarakhand -> around Nepal southern border -> Sikkim
  [80.95, 30.25],
  [80.15, 28.9],
  [81.6, 27.95],
  [83.9, 27.35],
  [85.9, 26.65],
  [88.15, 26.45],
  [88.05, 27.85],
  [88.95, 27.95],
  // Around Bhutan southern border -> Arunachal Pradesh -> Nagaland -> Manipur -> Mizoram
  [88.95, 26.85],
  [92.05, 26.85],
  [91.75, 27.85],
  [94.3, 29.25],
  [97.35, 28.2],
  [95.4, 26.9],
  [94.65, 25.1],
  [93.25, 22.05],
  [92.25, 22.15],
  // Around Bangladesh border -> Tripura -> Meghalaya -> West Bengal -> Sundarbans
  [91.15, 23.85],
  [92.4, 24.9],
  [90.0, 25.3],
  [89.85, 26.25],
  [88.35, 26.35],
  [88.85, 25.2],
  [88.55, 24.2],
  [89.1, 21.55],
  // East coast (buffered seaward to cover Digha, Paradip, Puri, Visakhapatnam, Kakinada, Chennai, Puducherry, Nagapattinam, Rameswaram, Kanyakumari; excludes Sri Lanka)
  [87.4, 21.45],
  [86.95, 20.4],
  [86.1, 19.65],
  [85.15, 19.1],
  [83.5, 17.55],
  [82.45, 16.7],
  [81.2, 15.6],
  [80.4, 14.3],
  [80.45, 13.0],
  [80.05, 11.75],
  [80.0, 10.3],
  [79.55, 9.2],
  [78.4, 8.6],
  [77.6, 7.95],
  // West coast (buffered seaward to cover Thiruvananthapuram, Kochi, Kozhikode, Mangaluru, Goa, Mumbai, Surat, Diu, Veraval, Porbandar, Dwarka)
  [76.8, 8.4],
  [76.1, 9.85],
  [75.55, 11.2],
  [74.7, 12.85],
  [73.65, 15.4],
  [72.65, 19.0],
  [72.55, 20.6],
  [72.2, 21.5],
  [71.1, 20.65],
  [70.25, 20.75],
  [69.45, 21.55],
  [68.75, 22.25],
  [69.4, 22.8],
  [68.4, 23.15],
  [68.05, 23.6]
];

const INDIA_ANDAMAN_NICOBAR_RING: Ring = [
  [92.05, 13.75],
  [93.25, 13.75],
  [94.05, 6.65],
  [92.35, 6.65],
  [92.05, 13.75]
];

const INDIA_LAKSHADWEEP_RING: Ring = [
  [71.55, 12.45],
  [74.15, 12.45],
  [74.15, 8.15],
  [71.55, 8.15],
  [71.55, 12.45]
];

// Mainland China outline (separates India, Nepal, Bhutan, Myanmar, Vietnam, Korea, Japan)
const CHINA_MAINLAND_RING: Ring = [
  [73.5, 39.5],
  [75.0, 40.5],
  [80.0, 42.2],
  [82.5, 45.2],
  [87.5, 49.2],
  [91.0, 47.2],
  [96.5, 42.8],
  [105.0, 42.0],
  [112.0, 44.8],
  [117.5, 47.0],
  [116.5, 49.5],
  [121.0, 53.5],
  [126.5, 53.0],
  [131.0, 47.8],
  [135.1, 48.4],
  [134.0, 45.0],
  [131.2, 42.6],
  [128.1, 41.9],
  [124.2, 39.8],
  [121.0, 38.6],
  [122.8, 37.4],
  [120.5, 35.0],
  [122.3, 31.2],
  [121.8, 28.0],
  [119.8, 25.0],
  [117.0, 23.4],
  [114.6, 22.55],
  [114.23, 22.555],
  [114.06, 22.515],
  [113.85, 22.42],
  [113.5, 22.12],
  [112.5, 21.5],
  [109.7, 20.1],
  [108.0, 21.5],
  [105.5, 23.0],
  [102.0, 22.3],
  [100.0, 21.1],
  [98.7, 24.0],
  [97.5, 28.3],
  [94.3, 29.3],
  [91.8, 27.9],
  [89.0, 27.8],
  [88.0, 27.9],
  [85.8, 28.2],
  [81.0, 30.3],
  [79.1, 31.5],
  [79.5, 34.3],
  [77.8, 35.6],
  [75.1, 37.0],
  [73.5, 39.5]
];

const CHINA_HAINAN_RING: Ring = [
  [108.55, 20.2],
  [111.15, 20.2],
  [111.15, 18.05],
  [108.55, 18.05],
  [108.55, 20.2]
];

// Hong Kong SAR outline (tracks south of Shenzhen River to avoid Shenzhen urban core)
const HONG_KONG_RING: Ring = [
  [113.82, 22.15],
  [113.84, 22.4],
  [113.97, 22.48],
  [114.06, 22.515],
  [114.13, 22.535],
  [114.23, 22.555],
  [114.45, 22.5],
  [114.45, 22.14],
  [113.82, 22.15]
];

// Singapore outline (tracks south of Johor Strait to exclude Johor Bahru, Malaysia)
const SINGAPORE_RING: Ring = [
  [103.6, 1.3],
  [103.64, 1.38],
  [103.71, 1.445],
  [103.78, 1.46],
  [103.85, 1.45],
  [103.93, 1.42],
  [104.06, 1.4],
  [104.08, 1.25],
  [103.85, 1.16],
  [103.62, 1.18],
  [103.6, 1.3]
];

const COUNTRY_GEOMETRIES: Record<string, CountryGeometry> = {
  IN: {
    polygons: [
      INDIA_MAINLAND_RING,
      INDIA_ANDAMAN_NICOBAR_RING,
      INDIA_LAKSHADWEEP_RING
    ]
  },
  CN: {
    polygons: [CHINA_MAINLAND_RING, CHINA_HAINAN_RING]
  },
  HK: {
    polygons: [HONG_KONG_RING]
  },
  SG: {
    polygons: [SINGAPORE_RING]
  }
};

// Natural Earth 1:10m Admin 0 Countries, United States feature.
const US_POLYGONS = (usBoundary as Ring[][]).map(([outer, ...holes]) => {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of outer) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return { outer, holes, minLon, maxLon, minLat, maxLat };
});

function pointInRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersects =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function isPointInCountry(
  lat: number,
  lng: number,
  countryCode: string
): boolean {
  const code = countryCode.toUpperCase();
  if (code === "US") {
    return US_POLYGONS.some(({ outer, holes, minLon, maxLon, minLat, maxLat }) =>
      lng >= minLon && lng <= maxLon && lat >= minLat && lat <= maxLat &&
      pointInRing(lng, lat, outer) &&
      !holes.some((hole) => pointInRing(lng, lat, hole))
    );
  }

  const geometry = COUNTRY_GEOMETRIES[code];
  return geometry?.polygons.some((ring) => pointInRing(lng, lat, ring)) ?? false;
}
