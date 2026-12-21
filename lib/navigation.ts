export function safeNext(value: string | null | undefined) {
  if (!value || /[\\\s]/.test(value)) return '/';
  const path = value.split('?')[0];
  return /^\/(?:t\/[\w-]+(?:\/v\/[\w-]+)?|d\/[\w-]+)?$/.test(path) ? value : '/';
}

export function dashboardPath(id: string, tab = 1) {
  return `/d/${encodeURIComponent(id)}?tab=${tab}`;
}

export function dashboardTab(tabs: {id: string; name: string}[], hint: string | null) {
  if (!hint) return tabs[0];
  return (/^\d+$/.test(hint) ? tabs[Number(hint) - 1]
    : tabs.find(t => t.id === hint || t.name.toLowerCase().includes(hint.toLowerCase()))) ?? tabs[0];
}

export function navigate(path: string, replace = false) {
  if (location.pathname + location.search === path) return;
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
}
