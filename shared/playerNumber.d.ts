type NumberedPlayer = { lotOrder?: number | null };

export function playerNumberQuery(query: string): string | null;
export function matchesPlayerNumber(player: NumberedPlayer, query: string): boolean;
export function playerDisplayName(player: NumberedPlayer & { name: string }): string;
