/**
 * Service worker registration with a safe update flow.
 * The worker only caches its own versioned precache list; when a new worker
 * takes control the user is offered a reload instead of silently mixing
 * old and new files.
 */
export type UpdateNotifier = (message: string, actionLabel: string, onAction: () => void) => void;

export function registerServiceWorker(notify?: UpdateNotifier): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (import.meta.env.DEV) return; // the dev server does not serve the generated sw.js

  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    if (hadController) {
      // An updated worker took over: offer a reload to use the new version.
      notify?.('A new version is ready.', 'Reload', () => {
        reloading = true;
        window.location.reload();
      });
    }
  });

  const doRegister = (): void => {
    const swUrl = new URL('sw.js', document.baseURI).href;
    navigator.serviceWorker
      .register(swUrl, { scope: new URL('./', document.baseURI).pathname })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          // Nothing to do here: skipWaiting + controllerchange handles the update.
        });
        // Check for updates when the app returns to the foreground.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
        });
      })
      .catch((err: unknown) => {
        console.warn('Service worker registration failed', err);
      });
  };

  if (document.readyState === 'complete') doRegister();
  else window.addEventListener('load', doRegister, { once: true });
}
