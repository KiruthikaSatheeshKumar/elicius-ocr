/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Poppins", "system-ui", "sans-serif"] },
      colors: {
        brand: { 50: "#eef2ff", 100: "#e0e7ff", 500: "#6366f1", 600: "#4f46e5", 700: "#4338ca", 900: "#1e1b4b" },
        ink: "#1e293b", rule: "#e2e8f0", sheet: "#f5f7fb",
        bad: "#dc2626", good: "#15803d", warn: "#d97706",
      },
      boxShadow: { card: "0 1px 3px rgb(15 23 42 / .08), 0 4px 14px rgb(79 70 229 / .08)" },
    },
  },
  plugins: [],
};
