import jwt from "jsonwebtoken"
import { createHash, randomUUID } from "crypto"
import { IUserAuth } from "../types/express.d"

//generates AccessToken and Referesh token, intakes IUserAuth. 


export const generateAccessToken = (payload: IUserAuth): string => {
  return jwt.sign(
    payload,
    process.env.JWT_SECRET as string,
    { expiresIn: "15m" }
  )
}

export const hashRefreshToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex")

export const generateRefreshToken = (payload: {id: string}, previousToken?: string): string => {
  return jwt.sign(
    { id: payload.id, ...(previousToken ? { previousTokenHash: hashRefreshToken(previousToken) } : {}) },
    process.env.JWT_REFRESH_SECRET as string,
    { expiresIn: "30d", jwtid: randomUUID() }
  )
}
