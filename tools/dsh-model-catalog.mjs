/** Host-side DSH model inventory. Only provider/model labels leave this module. */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const excluded = new BlockList();
for (const [network, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],
  ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]]) excluded.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [['2001::',32], ['2001:db8::',32], ['2002::',16]]) excluded.addSubnet(network,prefix,'ipv6');
async function publicEndpoint(raw, resolve) {
  try {
    const url = new URL(raw);
    if (url.username || url.password || /[{}]/.test(raw)) return null;
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const host = url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'');
    if (host === 'localhost' || host.endsWith('.localhost')) return false;
    const ips = isIP(host) ? [{address:host}] : await resolve(host,{all:true});
    const local = new BlockList();
    for (const nic of Object.values(networkInterfaces()).flat()) if (nic?.address) local.addAddress(nic.address.split('%')[0],nic.family.toLowerCase());
    if (!ips.length) return null;
    local.addSubnet('127.0.0.0',8,'ipv4');
    local.addAddress('::1','ipv6');
    let unresolved = false;
    for (const {address} of ips) {
      const family = isIP(address);
      if (!family) return null;
      const type = family === 4 ? 'ipv4' : 'ipv6';
      if (local.check(address,type)) return false;
      // A private address can belong to another machine. The host supplies no deployment fact for it.
      if (excluded.check(address,type) || (family === 6 && !/^[23]/.test(address))) unresolved = true;
    }
    return unresolved ? null : true;
  } catch { return null; }
}

// A directory failure at one service must not hide the other providers. The host owns discovery.
async function within(run, timeoutMs, signal) {
  const controller = new AbortController();
  const lifetime = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  lifetime.throwIfAborted();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(lifetime.reason);
    lifetime.addEventListener('abort', onAbort, {once:true});
  });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await Promise.race([run(lifetime), aborted]); }
  finally { clearTimeout(timer); lifetime.removeEventListener('abort', onAbort); }
}

// DSH publishes both endpoint URLs and cloud identifiers in baseURLEnv. Only the
// URL fields identify a destination. The others are inputs to a provider's SDK.
const cloudIdentifiers = new Set([
  'AWS_REGION', 'AWS_DEFAULT_REGION', 'AZURE_OPENAI_RESOURCE_NAME', 'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_GATEWAY_ID', 'GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION',
]);

function configuredEndpoint(id, entry, settings, environment) {
  if (!entry || entry.error || !Array.isArray(entry.settingsPath)) return null;
  const namespace = settings.find(row => row?.ns === entry.settingsNs);
  if (!namespace) return null;
  const profile = entry.settingsPath.reduce((obj, key) => obj && Object.hasOwn(obj, key) ? obj[key] : undefined, namespace.value);
  if (profile?.baseURL !== undefined) return profile.baseURL;

  const variable = name => environment ? environment.get(name)?.value : process.env[name];
  if (!entry.settingsPath.length && ['deepseek-account', 'deepseek-official'].includes(id)) {
    return variable('DEEPSEEK_BASE_URL') ?? 'https://api.deepseek.com/anthropic';
  }
  const names = entry.baseURLEnv ?? [];
  if (!Array.isArray(names)) return null;
  for (const name of names) {
    if (cloudIdentifiers.has(name)) continue;
    const value = variable(name);
    if (value) return value;
  }
  return names.some(name => cloudIdentifiers.has(name)) ? null : entry.defaultBaseURL;
}

function inventory(getService, onlyProvider) {
  const llm = getService('llm');
  const providers = llm?.listProviders?.();
  if (!Array.isArray(providers) || typeof llm?.listModels !== 'function') throw Error('model catalog unavailable');
  const directory = llm.listConfigurableProviders?.();
  const settings = getService('settings')?.describe?.({ redactSecrets: true });
  const environment = getService('launchEnvironment');
  const routes = new Map();
  let partial = false;
  if (!Array.isArray(directory) || !Array.isArray(settings)) return {llm, routes, partial:true};
  for (const item of providers) {
    const id = item?.id;
    if (onlyProvider !== undefined && id !== onlyProvider) continue;
    try {
      const entry = directory.find(row => row?.provider === id);
      const url = configuredEndpoint(id, entry, settings, environment);
      if (id && typeof url === 'string' && url) routes.set(id, url);
      else partial = true;
    } catch {
      // A provider-specific settings/environment failure leaves the other routes usable.
      partial = true;
    }
  }
  return {llm, routes, partial};
}

export function createDshModelCatalog(getService, resolve = lookup, timeoutMs = 5000) {
  // Cordis returns a new contextual wrapper on every read. Compare its owner,
  // but call the service through the wrapper so DSH keeps the caller context.
  const serviceIdentity = service => service?.[Symbol.for('cordis.original')] ?? service;
  const sameRoute = (route, checked) => {
    const snap = inventory(getService, route.provider);
    return serviceIdentity(snap.llm) === serviceIdentity(checked.llm) && snap.routes.get(route.provider) === checked.endpoint;
  };
  async function models(snapshot, provider, signal) {
    const endpoint = snapshot.routes.get(provider);
    if (!endpoint) throw Error('missing route');
    const remote = await publicEndpoint(endpoint, resolve);
    signal.throwIfAborted();
    if (remote === null) throw Error('route unknown');
    if (!remote) return [];
    const route = {provider}, checked = {llm:snapshot.llm, endpoint};
    if (!sameRoute(route, checked)) throw Error('route changed');
    const entries = await snapshot.llm.listModels(provider);
    signal.throwIfAborted();
    if (!sameRoute(route, checked)) throw Error('route changed');
    return entries.filter(m => m?.provider === provider && typeof m.id === 'string' && m.id)
      .map(m => ({provider,model:m.id,name:typeof m.name === 'string' && m.name || m.id}));
  }
  return {
    async list() {
      const snapshot = inventory(getService);
      const results = await Promise.allSettled([...snapshot.routes.keys()].map(id => within(signal => models(snapshot,id,signal), timeoutMs)));
      return {models:results.flatMap(r => r.status === 'fulfilled' ? r.value : []),
        partial:snapshot.partial || results.some(r => r.status === 'rejected')};
    },
    async check(route, signal) {
      if (!route?.provider || !route.model) return null;
      try {
        const snapshot = inventory(getService, route.provider);
        const entries = await within(lifetime => models(snapshot,route.provider,lifetime), timeoutMs, signal);
        if (!entries.some(m => m.model === route.model)) return null;
        return {llm:snapshot.llm, endpoint:snapshot.routes.get(route.provider)};
      } catch { return null; }
    },
    async current(route, checked, signal) {
      try {
        return sameRoute(route, checked) && await within(() => publicEndpoint(checked.endpoint,resolve), timeoutMs, signal) === true && sameRoute(route, checked);
      } catch { return false; }
    },
  };
}
