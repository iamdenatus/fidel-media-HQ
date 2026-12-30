/** Rules the runner cannot be talked out of by a plan: no money, messages, accounts or destructive actions. */
const BLOCKED = /(\b(pay|payment|buy|purchase|checkout|order now|subscribe|upgrade|activate|donate|send|post|publish|share|delete|remove|uninstall|install|erase|reset|sign ?(in|up|out)|log ?(in|out)|register|transfer|withdraw|deposit|top ?up|confirm|submit|accept|agree|check for updates|relaunch|restart)\b|\b(lipa|nunua|tuma|futa|ondoa|hamisha|toa pesa|thibitisha|jisajili|ingia|kubali)\b)/i;

export const blockedLabel = label => BLOCKED.test(String(label ?? ''));

/** A web run may only read: other hosts and anything that writes are stopped at the network. */
export function requestAllowed({ url, method, isNavigation }, allowHosts) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) return false;
  if (!isNavigation) return true;
  const u = new URL(url);
  return allowHosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h));
}

/** "tested" is earned: every step passed, something was checked, and there is a picture of it. */
export function testStatus({ steps, failed, screenshots }) {
  const checked = steps.some(s => s.do.startsWith('expect'));
  return !failed && checked && screenshots > 0 ? 'tested' : 'unverified';
}
