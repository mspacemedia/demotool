import './styles.css';

// ?vjout=1 is the fullscreen VJ output window: it runs only an engine (no editor UI, store or autosave).
if (new URLSearchParams(location.search).has('vjout')) {
  void import('./vj/output').then((m) => m.startOutput());
} else {
  void Promise.all([import('react-dom/client'), import('./App'), import('./runtime')]).then(([{ createRoot }, { App }, { ready }]) =>
    // restore the autosaved project before the UI mounts, so panels don't flash the default project
    ready.finally(() => createRoot(document.getElementById('root')!).render(<App />)),
  );
}
