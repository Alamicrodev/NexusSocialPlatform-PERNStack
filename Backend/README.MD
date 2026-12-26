# NEXUS — Backend (PERN)

This is the Express, TypeScript, and Prisma API server for NEXUS. It connects to PostgreSQL and provides the REST API, authentication, Socket.IO chat and notifications, email workflows, and optional static hosting for the frontend.

See the [root README](../README.md) for the full project overview and deployment options.

## Features

- JWT access and refresh tokens, Google OAuth, role and permission checks
- PostgreSQL data access through Prisma
- REST API with Zod validation and Swagger documentation at `/api/v1/docs`
- Socket.IO chat and live notifications
- Cloudinary media uploads
- Transactional and bulk email through Brevo's HTTPS API
- Scheduled email jobs with `node-cron`
- Serves the built React app when `../Frontend-neo/dist` is present

## Requirements and configuration

- Node.js 18+ and npm
- PostgreSQL database
- Optional Redis for Google mobile OAuth code exchange

Copy `.env.template` to `.env` and configure at least `DATABASE_URL`, `JWT_SECRET`, and `JWT_REFRESH_SECRET`. Configure Cloudinary and other integrations as needed. For email, set `BREVO_API_KEY` and `EMAIL_FROM` to a sender verified in Brevo. The commented SMTP variables are an alternative for hosting providers that allow outbound SMTP; Render blocks outbound SMTP ports 25, 465, and 587, so the Brevo HTTPS API is used there.

## Local development

```bash
cd Backend
npm install
npx prisma generate
npx prisma db push
npm run dev
```

The API runs on the configured `PORT` (5000 by default). The frontend can run separately through Vite during development.

## Build and run

```bash
cd Backend
npm install
npx prisma generate
npm run build
npm start
```

## Serve the frontend from this backend

The server checks for the frontend build at `../Frontend-neo/dist`. When the folder exists, it serves its static assets and routes frontend page requests to `index.html`; API routes remain under `/api`.

From the repository root, build the frontend before starting the backend:

```bash
cd Frontend-neo
npm install
npm run build
cd ../Backend
npm install
npx prisma generate
npm run build
npm start
```

For same-origin deployments, the frontend defaults to `/api/v1` for API requests and the current origin for Socket.IO. Set `VITE_API_BASE_URL` and `VITE_SOCKET_URL` in `Frontend-neo/.env` only when hosting the frontend separately. Vite embeds these values at build time. Set backend `SERVER_URL` and `CLIENT_URL` to the deployed backend URL.

For Render with the repository root as the service root:

- Build command: `cd Frontend-neo && npm ci && npm run build && cd ../Backend && npm ci && npx prisma generate && npm run build`
- Start command: `cd Backend && npm start`
- Health check path: `/healthz`

If hosting the frontend separately, build and deploy `Frontend-neo/dist` on that host, set both Vite API and Socket.IO URLs to the backend's public URL before building, and set backend `CLIENT_URL` to the frontend origin.
