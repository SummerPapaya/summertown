import devServer from "@hono/vite-dev-server"
import path from "path"
const __dirname = import.meta.dirname
import react from "@vitejs/plugin-react"
import { defineConfig, type Connect } from "vite"
import { inspectAttr } from 'plugin-inspect-react-code'
import fs from "fs"

/* The artwork lives in art/ (ignored by git; it is in R2, see
 * scripts/art.mjs) rather than public/. Serve it at the same root paths the
 * Worker does in production, e.g. /scene-hotel.png. */
const ART_DIR = path.resolve(__dirname, "art")
const ART_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }
const serveArt: Connect.NextHandleFunction = (req, res, next) => {
  const name = decodeURIComponent((req.url ?? "").split("?")[0].slice(1))
  const ext = /^[A-Za-z0-9][A-Za-z0-9@._-]*\.(png|jpe?g|webp)$/i.exec(name)?.[1].toLowerCase()
  const file = ext && path.join(ART_DIR, name)
  if (!file || !fs.existsSync(file)) return next()
  res.setHeader("Content-Type", ART_TYPES[ext])
  res.setHeader("Cache-Control", "no-cache")
  fs.createReadStream(file).pipe(res)
}
const artwork = {
  name: "summertown-artwork",
  configureServer: (server: { middlewares: Connect.Server }) => void server.middlewares.use(serveArt),
  configurePreviewServer: (server: { middlewares: Connect.Server }) => void server.middlewares.use(serveArt),
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    devServer({ entry: "api/boot.ts", exclude: [/^\/(?!api\/).*$/] }),
    artwork, inspectAttr(), react()],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@contracts": path.resolve(__dirname, "./contracts"),
      "@db": path.resolve(__dirname, "./db"),
      "db": path.resolve(__dirname, "./db"),
    },
  },
  envDir: path.resolve(__dirname),
  build: {
    outDir: path.resolve(__dirname, "dist/public"),
    emptyOutDir: true,
  },
});
