import React from 'react'
import ReactDOM from 'react-dom/client'
import { requestJson } from '../shared/requestJson.js'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { lazyWithRecovery } from './utils/lazyWithRecovery'
import './index.css'
import './auctionThemes.css'

const params = new URLSearchParams(window.location.search);
const tournamentId = params.get('tournamentId');
const playerPortal = ['player', 'user'].includes(params.get('portal') || '');
const publicDirectory = params.get('mode') === 'registrations' && tournamentId && !playerPortal;
const App = lazyWithRecovery(() => import('./App'));
const Committee = lazyWithRecovery(() => import('./components/CommitteeView'));
const Directory = lazyWithRecovery(() => import('./components/RegistrationSummaryView').then(module => ({
  default: module.RegistrationSummaryPage,
})));
const initialRequest = publicDirectory
  ? requestJson(`/api/public/tournaments/${encodeURIComponent(tournamentId)}/players-directory?preview=1`, { cache: 'no-store' }, 10000)
  : undefined;
// The directory handles this error once its code finishes loading.
void initialRequest?.catch(() => {});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <React.Suspense fallback={<div id="boot-splash" role="status" aria-label="Loading Auction Pro">
        <div className="ring" aria-hidden="true" />
        <div className="brand">Auction <span>Pro</span></div>
      </div>}>
        {params.get('mode') === 'committee' ? <Committee /> : publicDirectory ? <Directory initialRequest={initialRequest} /> : <App />}
      </React.Suspense>
    </AppErrorBoundary>
  </React.StrictMode>,
);

// Register Service Worker for instant offline & 2G loading
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('ServiceWorker registration error:', err);
    });
  });
}

