import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleOAuthProvider } from '@react-oauth/google';
import App from './App.jsx';
import { config } from './api.js';
import './app.css';

// Google Identity Services gives the app an ID token directly: no client secret, no code exchange.
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <GoogleOAuthProvider clientId={config.googleClientId || 'missing-client-id'}>
      <App />
    </GoogleOAuthProvider>
  </StrictMode>,
);
