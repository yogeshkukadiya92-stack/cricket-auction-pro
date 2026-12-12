// Bid signals need only live state; other changes can invalidate the roster.
export function registerAuctionUpdates(app, { requireUser, owns }) {
  const streams = new Map();

  app.get('/api/tournaments/:id/auction-updates', requireUser, async (req, res) => {
    const id = req.params.id;
    if (!await owns(id, req.user.id)) return res.status(404).json({ error: 'Tournament not found' });
    if (res.destroyed) return;

    let subscribers = streams.get(id);
    if (!subscribers) streams.set(id, subscribers = new Set());
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    // Limit the stream lifetime so reconnects recheck the organizer session.
    const lifetime = setTimeout(() => res.end(), 5 * 60_000);
    const heartbeat = setInterval(() => write(': heartbeat\n\n'), 15_000);
    const write = message => {
      if (res.destroyed || res.writableEnded) return;
      if (!res.write(message)) res.destroy();
    };
    subscribers.add(write);
    res.once('close', () => {
      clearTimeout(lifetime);
      clearInterval(heartbeat);
      subscribers.delete(write);
      if (!subscribers.size) streams.delete(id);
    });
    write('retry: 1000\nevent: ready\ndata: {}\n\n');
  });

  return (tournamentId, { bidOnly = false } = {}) => {
    const event = bidOnly ? 'auction-bid' : 'auction-change';
    for (const write of streams.get(tournamentId) || []) write(`event: ${event}\ndata: {}\n\n`);
  };
}
