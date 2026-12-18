import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { startSync } from './store.js';
import './styles.css';

startSync();
createRoot(document.getElementById('root')).render(<App />);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
