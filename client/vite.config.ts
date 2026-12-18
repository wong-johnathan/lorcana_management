import { defineConfig, type Connect } from "vite";
import react from "@vitejs/plugin-react";

// Match the nginx route before Vite's SPA fallback. The camera is a top-level
// document with its own CSP. No React or authentication bootstrap runs here.
const artworkRoute: Connect.NextHandleFunction = (req, _res, next) => {
  const path = req.url?.split("?")[0];
  if (path === "/beta/artwork-test" || path === "/beta/artwork-test/") {
    req.url = "/beta/artwork-test/index.html";
  }
  next();
};

export default defineConfig({
  plugins: [
    react(),
    {
      name: "artwork-test-route",
      configureServer(server) { server.middlewares.use(artworkRoute); },
      configurePreviewServer(server) { server.middlewares.use(artworkRoute); },
    },
  ],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_URL || "http://localhost:3001",
        changeOrigin: true,
      },
    },
  },
});
