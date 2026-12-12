// Bid signals need only live state; other changes can invalidate the roster.
export function registerAuctionUpdates(app, { requireUser, owns, exists = async () => false, invalidatePublicSummary = () => {} }) {
  const streams = new Map();

  app.get('/api/tournaments/:id/auction-updates', requireUser, async (req, res) => {
    const id = req.params.id;
    if (!await owns(id, req.user.id)) return res.status(404).json({ error: 'Tournament not found' });
    subscribe(id, res);
  });

  app.get('/api/public/tournaments/:id/auction-updates', async (req, res) => {
    const id = req.params.id;
    if (!await exists(id)) return res.status(404).json({ error: 'Tournament not found' });
    subscribe(id, res);
  });

  function subscribe(id, res) {
    if (res.destroyed) return;

    let subscribers = streams.get(id);
    if (!subscribers) streams.set(id, subscribers = new Set());
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    // Reconnect periodically to recheck access and catch changes from other instances.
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
  }

  return (tournamentId, { bidOnly = false } = {}) => {
    invalidatePublicSummary(tournamentId);
    const event = bidOnly ? 'auction-bid' : 'auction-change';
    for (const write of streams.get(tournamentId) || []) write(`event: ${event}\ndata: {}\n\n`);
  };
}
