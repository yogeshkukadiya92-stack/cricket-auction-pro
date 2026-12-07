export function getAuctionBasePrice(player, tournamentBasePrice) {
  if (!Number.isSafeInteger(tournamentBasePrice) || tournamentBasePrice <= 0 ||
      player.status === 'SOLD' || player.category === 'ACCELERATED') return player.basePrice;
  return player.usesTournamentBasePrice === true ? tournamentBasePrice : Math.max(player.basePrice, tournamentBasePrice);
}
