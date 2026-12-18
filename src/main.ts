import './style.css';
import { App } from './app/App';
import { registerServiceWorker } from './pwa/registerSw';

function boot(): void {
  try {
    const app = new App();
    registerServiceWorker((message, label, onAccept) => {
      app.ui.showToast(message, label, onAccept, 9000);
    });
  } catch (err) {
    console.error('Snake Arena failed to start', err);
    const pre = document.createElement('pre');
    pre.style.cssText = 'position:fixed;inset:0;margin:auto;padding:24px;color:#fca5a5;white-space:pre-wrap;z-index:99;';
    pre.textContent = `Snake Arena could not start.\n${err instanceof Error ? err.message : String(err)}`;
    document.body.appendChild(pre);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
