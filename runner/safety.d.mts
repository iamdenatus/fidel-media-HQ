export function blockedLabel(label: unknown): boolean;
export function requestAllowed(r: { url: string; method: string; isNavigation: boolean }, allowHosts: string[]): boolean;
export function testStatus(t: { steps: { do: string }[]; failed: string; screenshots: number }): 'tested' | 'unverified';
