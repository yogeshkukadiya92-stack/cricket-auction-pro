export function playerNumberQuery(query) {
  return /^#?\s*(\d+)$/.exec(query.trim())?.[1] ?? null;
}

export function matchesPlayerNumber(player, query) {
  return player.lotOrder != null && String(player.lotOrder) === playerNumberQuery(query);
}

export function playerDisplayName(player) {
  return player.lotOrder > 0 ? `#${player.lotOrder} ${player.name}` : player.name;
}

export function playersByLotNumber(players) {
  const lot = player => {
    const number = Number(player.lotOrder);
    return Number.isSafeInteger(number) && number > 0 ? number : Infinity;
  };
  return [...players].sort((a, b) => lot(a) - lot(b));
}
