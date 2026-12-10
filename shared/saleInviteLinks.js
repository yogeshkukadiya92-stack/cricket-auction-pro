export function normalizeSaleInviteLink(value, service) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;
  try {
    const url = new URL(/^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const validHost = service === 'whatsapp'
      ? url.hostname === 'chat.whatsapp.com'
      : /^(?:[a-z0-9-]+\.)*(?:cricheroes\.com|cricheroes\.in|cricheroes\.app|cricheroes\.page\.link)$/.test(url.hostname);
    return validHost && !url.username && !url.password && !url.port && url.pathname !== '/' ? url.href : null;
  } catch {
    return null;
  }
}
