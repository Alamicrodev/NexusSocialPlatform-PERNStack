// ============================================================================
// PRISMA CLIENT SINGLETON (replaces Mongoose's global connection)
// ============================================================================
// In MERN (Mongoose), you call `mongoose.connect(url)` once and import models
// directly (e.g., `import User from "../models/User.model"`).
//
// In PERN (Prisma), you instantiate a single `PrismaClient` instance and reuse
// it across the entire application. Every model is accessed as a property on
// this client: `prisma.user`, `prisma.post`, `prisma.blog`, etc.
//
// Why a singleton?
// In development, `ts-node-dev` hot-reloads files. Without storing the client
// on `globalThis`, each reload would open a new PostgreSQL connection pool and
// quickly exhaust Postgres's `max_connections` limit.
// ============================================================================

import { PrismaClient } from "@prisma/client"

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  })

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma
}

export default prisma
