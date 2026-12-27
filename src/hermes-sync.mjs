// Prefer the installed picker, not a union with retired releases.
export function providerChoices(bundled, live, current) {
  const providers = { ...(live && Object.keys(live).length ? live : bundled) };
  if (current && !Object.hasOwn(providers, current)) {
    providers[current] = bundled[current] || { label: current, models: [] };
  }
  return providers;
}

export function settingsChoices(base, fields = {}) {
  const known = new Set();
  const groups = base.map(group => ({ ...group, items: group.items.map(item => {
    known.add(item.key);
    const options = fields[item.key];
    return options?.length ? { ...item, type: 'select', options } : item;
  }) }));
  const extra = Object.entries(fields)
    .filter(([key, options]) => !known.has(key) && options.length)
    .map(([key, options]) => ({ key, options, type: 'select', label: key.replaceAll('_', ' ').replaceAll('.', ' · ') }));
  if (extra.length) groups.push({ section: 'More Hermes settings', items: extra });
  return groups;
}

// Capture the revision before reading. An update mid-read must trigger another pass.
export function watchChanges(signature, refresh) {
  let last, pending;
  return async (force = false) => {
    if (pending) return pending;
    const revision = signature();
    if (!force && revision === last) return;
    pending = Promise.resolve().then(refresh);
    try {
      if (await pending) last = revision;
    } finally {
      pending = null;
    }
  };
}
