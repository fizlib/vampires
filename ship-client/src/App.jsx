import React, { lazy, Suspense } from 'react';
import { usePath } from './router.js';
import { ToastProvider, OfflineBar, Loader } from './ui.jsx';
import Home from './Home.jsx';

const HostApp = lazy(() => import('./host/HostApp.jsx'));
const PlayerApp = lazy(() => import('./player/PlayerApp.jsx'));

// Routes:  /            join form
//          /vedejas     host console
//          /BCDF        join link for voyage BCDF (QR codes point here)
const CODE_RE = /^\/([A-Za-z]{4})\/?$/;

export default function App() {
  const path = usePath();
  let page;
  if (path.startsWith('/vedejas')) page = <HostApp />;
  else if (CODE_RE.test(path)) page = <PlayerApp code={path.match(CODE_RE)[1].toUpperCase()} />;
  else page = <Home />;
  return (
    <ToastProvider>
      <OfflineBar />
      <Suspense fallback={<div className="app mood mood-morning paper-grain"><Loader /></div>}>{page}</Suspense>
    </ToastProvider>
  );
}
