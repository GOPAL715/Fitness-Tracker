import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AuthProvider } from "./lib/auth";
import { LocaleProvider } from "./lib/i18n";
import { installNativeShell } from "./lib/nativeShell";
import { installDiagnostics } from "./lib/diagnostics";
import "./index.css";

// Marks the document for safe-area CSS when bundled inside the Capacitor shell.
// On the web this writes data-shell="web", which no shell selector matches.
installNativeShell();

// On-device diagnostics ring buffer (Profile → Download diagnostics exports it).
installDiagnostics();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <LocaleProvider>
          <App />
        </LocaleProvider>
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);


