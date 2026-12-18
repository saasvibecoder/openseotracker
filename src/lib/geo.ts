/**
 * Supported Google location codes and language codes for keyword research.
 *
 * Codes follow Google Ads geo targets / API language codes used by DataForSEO.
 * The UI offers these as selectors; the API accepts any code the provider
 * supports — an unknown combination is passed through and the provider's own
 * validation decides, so no market is silently substituted.
 */

export interface GeoOption {
  code: number;
  name: string;
}

export interface LanguageOption {
  code: string;
  name: string;
}

export const LOCATIONS: GeoOption[] = [
  { code: 2840, name: 'United States' },
  { code: 2826, name: 'United Kingdom' },
  { code: 2276, name: 'Germany' },
  { code: 2250, name: 'France' },
  { code: 2724, name: 'Spain' },
  { code: 2380, name: 'Italy' },
  { code: 22124, name: 'Canada' },
  { code: 2036, name: 'Australia' },
  { code: 21076, name: 'Brazil' },
  { code: 2356, name: 'India' },
  { code: 2392, name: 'Japan' },
  { code: 2528, name: 'Netherlands' },
  { code: 2616, name: 'Poland' },
  { code: 2752, name: 'Sweden' },
  { code: 2484, name: 'Mexico' },
  { code: 2344, name: 'Hong Kong' },
  { code: 2702, name: 'Singapore' },
  { code: 2372, name: 'Ireland' },
  { code: 2756, name: 'Switzerland' },
  { code: 2404, name: 'South Korea' },
];

export const LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'German' },
  { code: 'fr', name: 'French' },
  { code: 'es', name: 'Spanish' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'nl', name: 'Dutch' },
  { code: 'pl', name: 'Polish' },
  { code: 'sv', name: 'Swedish' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'zh-cn', name: 'Chinese (Simplified)' },
];

export function locationName(code: number): string {
  return LOCATIONS.find((l) => l.code === code)?.name ?? `Location ${code}`;
}

export function languageName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}
