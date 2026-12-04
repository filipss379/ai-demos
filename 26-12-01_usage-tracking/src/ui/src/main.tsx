import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { ThemeProvider } from "@/theme/ThemeProvider";
import App from "./App.tsx";
import "./index.css";
import "./i18n";
import { store } from "./store";

const app = (
  <Provider store={store}>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </Provider>
);

createRoot(document.getElementById("root")!).render(
  import.meta.env.DEV ? <StrictMode>{app}</StrictMode> : app,
);
