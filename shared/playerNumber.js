export function playerNumberQuery(query) {
  return /^#?\s*(\d+)$/.exec(query.trim())?.[1] ?? null;
}

export function matchesPlayerNumber(player, query) {
  return player.lotOrder != null && String(player.lotOrder) === playerNumberQuery(query);
}

export function playerDisplayName(player) {
  return player.lotOrder > 0 ? `#${player.lotOrder} ${player.name}` : player.name;
}
