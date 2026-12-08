/* Entry-point: mounts the React root with Router and global CSS. */

import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
// Platform fonts, self-hosted (no font CDN): Fraunces for headings, Manrope for text.
// A restaurant's own heading font is loaded on demand (features/tablet/fonts.ts).
import "@fontsource-variable/fraunces";
import "@fontsource-variable/fraunces/wght-italic.css";
import "@fontsource-variable/manrope";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
