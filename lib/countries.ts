export type CountryOption = {
  code: string;
  name: string;
  region: string;
};

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: "IN", name: "印度", region: "南亚" },
  { code: "CN", name: "中国", region: "东亚" },
  { code: "HK", name: "香港", region: "东亚" },
  { code: "SG", name: "新加坡", region: "东南亚" },
  { code: "US", name: "美国", region: "北美" }
];

export const COUNTRY_CODES = new Set(COUNTRY_OPTIONS.map((country) => country.code));

export const COUNTRY_GROUPS: Array<{
  id: string;
  label: string;
  countries: string[];
}> = [];
