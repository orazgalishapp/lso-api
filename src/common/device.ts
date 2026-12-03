/**
 * Turns a User-Agent string into a short label for the "Active sessions" screen,
 * e.g. "Chrome, iPhone". Deliberately simple: a guess for humans, never used for security.
 */
export interface DeviceInfo {
  browser: string | null;
  os: string | null;
  label: string;
}

const BROWSERS: [RegExp, string][] = [
  [/YaBrowser\//, 'Yandex Browser'],
  [/Edg(A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

export function describeDevice(userAgent: string | null | undefined): DeviceInfo {
  const ua = userAgent ?? '';
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? null;
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? null;
  const label = [browser, os].filter(Boolean).join(', ') || 'Unknown device';
  return { browser, os, label };
}

/** "95.56.12.7" → "95.56.x.x"; IPv6 keeps the first two groups. Full IPs are not shown to users. */
export function maskIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.split('.').slice(0, 2).join('.') + '.x.x';
  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean);
    return groups.length >= 3 ? groups.slice(0, 2).join(':') + ':…' : null; // "::1" (localhost) → null
  }
  return null;
}
