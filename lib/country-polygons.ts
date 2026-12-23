/**
 * Offline country boundary checks for strict GPS verification (zero external geocoding cost).
 * Coordinates are [longitude, latitude] rings.
 * India (IN) has a detailed mainland + islands polygon carefully separating Pakistan,
 * China, Nepal, Bhutan, Bangladesh, and Sri Lanka.
 */

type LonLat = [number, number];
type Ring = LonLat[];

type CountryGeometry = {
  polygons?: Ring[];
  boxes?: Array<[minLat: number, maxLat: number, minLng: number, maxLng: number]>;
};

const INDIA_MAINLAND_RING: Ring = [
  // Kutch / Gujarat coast -> Rajasthan -> Punjab -> Jammu & Kashmir -> Ladakh
  [68.18, 23.62],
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
  [91.2, 23.85],
  [92.4, 24.9],
  [90.0, 25.3],
  [89.85, 26.25],
  [88.35, 26.35],
  [88.85, 25.2],
  [88.55, 24.2],
  [89.05, 21.65],
  // East coast: Odisha -> Andhra Pradesh -> Tamil Nadu -> Kanyakumari (excludes Sri Lanka)
  [87.0, 21.45],
  [85.2, 19.6],
  [83.35, 17.65],
  [81.1, 15.8],
  [80.35, 13.05],
  [79.9, 10.25],
  [79.4, 9.25],
  [78.25, 8.75],
  [77.55, 8.05],
  // West coast: Kerala -> Karnataka -> Goa -> Maharashtra -> Gujarat
  [76.15, 9.95],
  [74.75, 12.95],
  [73.75, 15.5],
  [72.75, 19.05],
  [72.65, 21.6],
  [70.8, 20.7],
  [68.95, 22.35],
  [68.18, 23.62]
];

const INDIA_ANDAMAN_NICOBAR_RING: Ring = [
  [92.1, 13.7],
  [93.2, 13.7],
  [94.0, 6.7],
  [92.4, 6.7],
  [92.1, 13.7]
];

const INDIA_LAKSHADWEEP_RING: Ring = [
  [71.6, 12.4],
  [74.1, 12.4],
  [74.1, 8.2],
  [71.6, 8.2],
  [71.6, 12.4]
];

const COUNTRY_GEOMETRIES: Record<string, CountryGeometry> = {
  IN: {
    polygons: [
      INDIA_MAINLAND_RING,
      INDIA_ANDAMAN_NICOBAR_RING,
      INDIA_LAKSHADWEEP_RING
    ]
  },
  CN: { boxes: [[18.0, 53.6, 73.4, 135.1]] },
  HK: { boxes: [[22.14, 22.58, 113.82, 114.45]] },
  SG: { boxes: [[1.15, 1.48, 103.6, 104.1]] },
  US: {
    boxes: [
      [24.3, 49.4, -125.0, -66.8], // Mainland US
      [51.0, 71.5, -179.2, -129.9], // Alaska
      [18.8, 22.3, -160.3, -154.7] // Hawaii
    ]
  }
};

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
  const geom = COUNTRY_GEOMETRIES[countryCode.toUpperCase()];
  if (!geom) return false;

  if (geom.polygons) {
    for (const ring of geom.polygons) {
      if (pointInRing(lng, lat, ring)) {
        return true;
      }
    }
  }

  if (geom.boxes) {
    for (const [minLat, maxLat, minLng, maxLng] of geom.boxes) {
      if (lat >= minLat && lat <= maxLat && lng >= minLng && lng <= maxLng) {
        return true;
      }
    }
  }

  return false;
}

export function findMatchingCountryForPoint(
  lat: number,
  lng: number,
  candidateCountries: string[]
): string | null {
  for (const code of candidateCountries) {
    if (isPointInCountry(lat, lng, code)) {
      return code;
    }
  }
  return null;
}
