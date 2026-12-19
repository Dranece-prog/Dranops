import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import { DetachedApp, detachedTarget } from './detached.js';

const root = document.getElementById('root');
// The same page serves the main window and each terminal detached into a window of its own.
const target = detachedTarget(window.location.search);
if (root) {
  createRoot(root).render(
    <StrictMode>
      {target ? <DetachedApp api={window.dranops} target={target} /> : <App api={window.dranops} />}
    </StrictMode>,
  );
}
