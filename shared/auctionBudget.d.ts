import { Team, Player, AuctionRules } from '../src/types';
export function getBidBudget(team: Team, players: Player[], rules: AuctionRules, playerBonus?: number): { bought: number; remainingSlots: number; reserve: number; maxBid: number; squadComplete: boolean };
export function withSlotReserve(rules: AuctionRules, basePrice?: number): AuctionRules & { minimumPlayerReserve: number };
