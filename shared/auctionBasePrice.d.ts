import type { Player } from '../src/types';

export function getAuctionBasePrice(
  player: Pick<Player, 'basePrice' | 'status' | 'category' | 'usesTournamentBasePrice'>,
  tournamentBasePrice?: number,
): number;
