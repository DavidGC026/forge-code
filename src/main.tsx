import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { loader } from '@monaco-editor/react';
import './index.css';

// Both the regular editor and Git diffs share the loader. Electron packages
// Monaco beside dist/ in app.asar. Vite serves the same installed files.
const base = new URL('../node_modules/monaco-editor/min/vs', document.baseURI);
loader.config({ paths: { vs: base.href } });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
