import type { Prisma } from "@prisma/client"
import jwt from "jsonwebtoken"
import { hashRefreshToken } from "./generateTokens"

// Requests that arrive together may reuse the same replacement for a short time.
export const REFRESH_REUSE_SECONDS = 10

// Lock the user row until the transaction ends so session changes cannot overwrite each other.
export async function lockSessionUser(tx: Prisma.TransactionClient, userId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE
  `
  return rows.length ? tx.user.findUnique({ where: { id: userId } }) : null
}

// Only return a replacement that is still active for this user and was issued recently.
export function findRecentRefreshSuccessor(tokens: string[], previousToken: string, userId: string) {
  const previousTokenHash = hashRefreshToken(previousToken)
  const now = Math.floor(Date.now() / 1000)
  return tokens.find((candidate) => {
    try {
      const claims = jwt.verify(candidate, process.env.JWT_REFRESH_SECRET as string)
      return typeof claims === "object" && claims.id === userId &&
        claims.previousTokenHash === previousTokenHash && typeof claims.iat === "number" &&
        now >= claims.iat && now - claims.iat <= REFRESH_REUSE_SECONDS
    } catch {
      return false
    }
  })
}
