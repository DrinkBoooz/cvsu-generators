// ── Application Bootstrapping & Lifecycle ─────────────────────────────
function bootstrapApp() {
  if (typeof initTheme === 'function') initTheme();
  if (typeof initScrollAwareDock === 'function') initScrollAwareDock();
  if (typeof updateStepperStatus === 'function') updateStepperStatus();
  if (typeof loadParserSettingsDefaults === 'function') loadParserSettingsDefaults();
  if (typeof loadCustomTemplatesUI === 'function') loadCustomTemplatesUI();

  // Observable telemetry sentinels for lifecycle verification
  window.__app_initialized__ = true;
  window.__app_bootstrap_runs = (window.__app_bootstrap_runs || 0) + 1;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapApp);
} else {
  bootstrapApp();
}

function onBridgeReady() {
  console.log('CvSU Gen Desktop pywebview ready.');
  const startupTasks = [];
  if (typeof syncInitialStateWithPython === 'function') {
    startupTasks.push(Promise.resolve(syncInitialStateWithPython()));
  }
  if (typeof syncUserPreferencesWithNative === 'function') {
    startupTasks.push(Promise.resolve(syncUserPreferencesWithNative()));
  }
  if (typeof loadWorkspaceListUI === 'function') {
    startupTasks.push(
      Promise.resolve(loadWorkspaceListUI()).then(() => {
        if (typeof restoreLastSessionOnStartup === 'function') {
          return restoreLastSessionOnStartup();
        }
      })
    );
  } else if (typeof restoreLastSessionOnStartup === 'function') {
    startupTasks.push(Promise.resolve(restoreLastSessionOnStartup()));
  }
  if (typeof loadTemplateSetsUI === 'function') {
    startupTasks.push(Promise.resolve(loadTemplateSetsUI()));
  }
  if (typeof loadCustomTemplatesUI === 'function') {
    startupTasks.push(Promise.resolve(loadCustomTemplatesUI()));
  }
  Promise.allSettled(startupTasks);
}

if (window.bridgeReadyPromise) {
  window.bridgeReadyPromise.then(onBridgeReady);
} else if (window.pywebview && window.pywebview.api) {
  onBridgeReady();
} else {
  window.addEventListener('pywebviewready', onBridgeReady, { once: true });
}
