import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import "./monaco-setup"; // configure Monaco to use local bundle, not CDN
import App from "./App";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);
