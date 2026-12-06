import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Self-hosted (the security policy only allows fonts from this site). Latin only, the weights the screens use.
import '@fontsource/geist-sans/latin-400.css';
import '@fontsource/geist-sans/latin-500.css';
import '@fontsource/geist-sans/latin-600.css';
import '@fontsource/geist-sans/latin-700.css';
import '@fontsource/geist-mono/latin-400.css';
import '@fontsource/space-grotesk/latin-500.css';
import '@fontsource/space-grotesk/latin-600.css';
import '@fontsource/space-grotesk/latin-700.css';
import './index.css';
import App from './App.jsx';
import PwaStatus from './components/PwaStatus.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { BrandProvider } from './context/BrandContext.jsx';
import { startErrorTracking } from './utils/errorTracking.js';

startErrorTracking();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <BrandProvider>
        <App />
      </BrandProvider>
      {/* Sits outside App so the offline banner and update prompt survive route changes
          and render above the login screen too. */}
      <PwaStatus />
    </ThemeProvider>
  </StrictMode>,
);
