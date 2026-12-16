# NEXUS — Frontend (PERN Stack)

This is the React + TypeScript + Vite frontend for **NEXUS**, a full-stack social media platform built with the **PERN stack** (PostgreSQL, Express, React, Node.js).

## Tech Stack
- **Framework & Build Tool:** React 19, TypeScript, Vite
- **State & Data Fetching:** Redux Toolkit (`react-redux`), TanStack Query (`@tanstack/react-query`)
- **Routing & HTTP:** React Router, Axios
- **Real-Time:** `socket.io-client`
- **UI & Styling:** Tailwind CSS v4, shadcn/ui (`@base-ui/react`), Lucide Icons, Hugeicons
- **Forms, Rich Text & Maps:** React Hook Form, Zod, TipTap, Leaflet / React-Leaflet, DOMPurify

## Local Setup
1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and configure your backend API/Socket URLs.
3. Start the dev server: `npm run dev`

## Run separately or let the backend serve the frontend

For development, run the Vite frontend and backend in separate terminals. The example `.env` points the API and Socket.IO client at the local backend.

For a deployment where Express also serves the website, build the frontend and then start the backend:

```bash
cd Frontend
npm install
npm run build
cd ../Backend
npm install
npx prisma generate
npm run build
npm start
```

The backend serves `Frontend/dist` if that folder exists. Before building for this same-origin setup, set `VITE_API_BASE_URL=/api/v1` and `VITE_SOCKET_URL=` in `Frontend/.env`. Vite bakes these values into the production files, so set them before `npm run build`.

The frontend can still be deployed on its own host. In that case, set `VITE_API_BASE_URL` and `VITE_SOCKET_URL` to the backend's public URL before building, and configure the backend's `CLIENT_URL` for the frontend origin. See the [backend README](../Backend/README.MD) for deployment commands.

---

## Vite & Production Notes

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```
