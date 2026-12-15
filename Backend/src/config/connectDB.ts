// ============================================================================
// DATABASE CONNECTION (PostgreSQL via Prisma)
// ============================================================================
// In MERN, `mongoose.connect(url)` established a persistent connection to MongoDB.
// In PERN with Prisma, Prisma manages a connection pool lazily, but calling
// `prisma.$connect()` at server startup verifies that PostgreSQL is reachable
// and `DATABASE_URL` is valid before accepting HTTP traffic.
// ============================================================================

import prisma from "./prisma"

const connectDB = async (): Promise<void> => {
  await prisma.$connect()
}

export default connectDB
