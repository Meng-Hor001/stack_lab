import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// confirm.html is the desktop's separate confirmation window.
export default defineConfig({ plugins: [tailwindcss()], build: { rollupOptions: { input: ["index.html", "confirm.html"] } } });
