import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
import { AppProvider } from "./ui";
import "./styles.css";

createRoot(document.getElementById("root")).render(<BrowserRouter><AppProvider><App /></AppProvider></BrowserRouter>);
