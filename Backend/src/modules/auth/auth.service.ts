import jwt from "jsonwebtoken"
import crypto from "crypto"
import { IUserAuth } from "../../types/express"
import bcrypt from "bcryptjs"
import prisma from "../../config/prisma"
import ApiError from "../../utils/apiError"
import { generateAccessToken, generateRefreshToken } from "../../utils/generateTokens"
import { findRecentRefreshSuccessor, lockSessionUser } from "../../utils/sessionTokens"
import sendEmail from "../../utils/sendEmail"
import { SignupInput, LoginInput } from "./auth.validation"
import { ZodEmail } from "zod"
import { Permission } from "../../types/models.types"
import { buildBackendUrl, buildFrontendUrl } from "../../utils/appUrls"

//This is the place where we have authentication services 
//We will create the controllers for these elsewhere 

// Interfaces/Data types 
interface SignupResult {
  message: string
  email: string
}

interface LoginResult {
  accessToken: string
  refreshToken: string
  user: IUserAuth
}

interface TokenResult {
  accessToken: string
  refreshToken: string
  user: IUserAuth
}

interface VerifyEmailResult {
  message: string
  accessToken: string
  refreshToken: string
  user: IUserAuth
}



interface MessageResult {
  message: string
}

// ─── Signup ───────────────────────────────────────────────────────────────────
export const signupService = async (data: SignupInput): Promise<SignupResult> => {
  const { username, email, password, referredBy } = data

  // check if user already exists (Prisma: findUnique on @unique columns)
  // check email first
  const existingEmail = await prisma.user.findUnique({ where: { email } })
  if (existingEmail) {
    throw new ApiError(409, "Email already exists")
  }

  // check username separately
  const existingUsername = await prisma.user.findUnique({ where: { username } })
  if (existingUsername) {
    throw new ApiError(409, "Username already taken")
  }

  // Hash password before saving (replaces Mongoose UserSchema.pre("save") hook)
  const salt = await bcrypt.genSalt(10)
  const hashedPassword = await bcrypt.hash(password, salt)

  // generate email verification token
  const emailVerificationToken = crypto.randomBytes(32).toString("hex") 
  const emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours
  // Build the API link with URLSearchParams so a trailing slash cannot create `//api`.
  const verificationUrl = buildBackendUrl("/api/v1/auth/verify-email", {
    token: emailVerificationToken,
  })

  // create user (Prisma: create with data object)
  await prisma.user.create({
    data: {
      username,
      email,
      password: hashedPassword,
      emailVerificationToken,
      emailVerificationExpires,
      // Store the referrer's username on the new user now, but do NOT increment referralCount yet.
      // The referral is only counted once the new user verifies their email in verifyEmailService,
      // preventing unverified/spam signups from inflating referral counts.
      ...(referredBy && referredBy !== username ? { referredBy } : {}),
    },
  })

  // send verification email
  await sendEmail({
    to: email,
    subject: "Verify your Nexus account",
    html: `
      <h1>Welcome to Nexus, ${username}!</h1>
      <p>Click the link below to verify your email address.</p>
      <a href="${verificationUrl}">Verify Email</a>
      <p>This link expires in 24 hours.</p>
    `,
  })


  return { message: "Account created. Verify email", email: email }
}


// ─── Resend Verification Email ────────────────────────────────────────────────
export const resendVerificationEmailService = async (email: string): Promise<MessageResult> => {
  const user = await prisma.user.findUnique({ where: { email } })

  // don't reveal if email exists or not
  if (!user) {
     throw new ApiError(404, "No account found with that email")
  }

  // if already verified no need to resend
  if (user.isVerified) {
    throw new ApiError(400, "Email is already verified")
  }

  // generate new token
  const emailVerificationToken = crypto.randomBytes(32).toString("hex")
  const emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours
  // Use the same canonical URL builder as signup when sending a replacement link.
  const verificationUrl = buildBackendUrl("/api/v1/auth/verify-email", {
    token: emailVerificationToken,
  })

  await prisma.user.update({
    where: { id: user.id },
    data: { emailVerificationToken, emailVerificationExpires },
  })

  await sendEmail({
    to: email,
    subject: "Verify your Nexus account",
    html: `
      <h1>Email Verification</h1>
      <p>Click the link below to verify your email address.</p>
      <a href="${verificationUrl}">Verify Email</a>
      <p>This link expires in 24 hours.</p>
    `,
  })

  return { message: "A verification link has been sent, please check your Email." }
}



// ─── Verify Email ─────────────────────────────────────────────────────────────
export const verifyEmailService = async (token: string): Promise<VerifyEmailResult> => {

  const user = await prisma.user.findFirst({
    where: {
      emailVerificationToken: token,
      emailVerificationExpires: { gt: new Date() },  // token not expired
    },
  })

  if (!user) {
    throw new ApiError(400, "Invalid or expired verification token")  
    //we will deal with this error in the controller try/catch block. 
  }

  // generate tokens so user is logged in immediately
  const payload: IUserAuth = {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    permissions: user.permissions as Permission[],
  }

  const accessToken = generateAccessToken(payload)      //from src/utils/generateTokens
  const refreshToken = generateRefreshToken({id: payload.id})

  await prisma.user.update({
    where: { id: user.id },
    data: {
      isVerified: true,
      emailVerificationToken: null,
      emailVerificationExpires: null,
      refreshTokens: { push: refreshToken },
    },
  })


  // Credit the referrer only after the new user has verified their email address.
  // Since emailVerificationToken is cleared above, this block can only execute once per signup.
  if (user.referredBy) {
    const referrer = await prisma.user.findUnique({ where: { username: user.referredBy } })

    if (referrer) {
      const newReferralCount = referrer.referralCount + 1
      const shouldGrantMediaPerm =
        newReferralCount >= 5 && !referrer.permissions.includes("comment:media")

      await prisma.user.update({
        where: { id: referrer.id },
        data: {
          referralCount: { increment: 1 },
          ...(shouldGrantMediaPerm
            ? { permissions: { push: "comment:media" } }
            : {}),
        },
      })
    }
    // If the referrer no longer exists, quietly continue without failing verification
  }


  return { 
    message: "Email verified successfully",
    accessToken,      
    refreshToken,
    user: payload,
  }
}

// ─── Login ────────────────────────────────────────────────────────────────────
export const loginService = async (data: LoginInput): Promise<LoginResult> => {
  const { email, password } = data
 
   console.log(email, password);

  // find user (Prisma: findUnique)
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) {
    throw new ApiError(401, "Invalid credentials")  // intentionally vague for security
  }


  //if this user has no password saved, it means it was a google login
  if (!user.password) {
    throw new ApiError(
      401,
      "This account uses Google sign-in. Please use the Continue with Google button."
    )
  }


  // check password (replaces Mongoose user.comparePassword)
  const isPasswordCorrect = await bcrypt.compare(password, user.password)
  if (!isPasswordCorrect) {
    throw new ApiError(401, "Invalid credentials")  // same message as above — don't reveal which field is wrong
  }
  
  //after password check, we don't wanna reveal the potential attackers that the account was banned or unverified
  
  // check if banned  
  if (user.isBanned) {
    throw new ApiError(403, "Your account has been banned", "ACCOUNT_BANNED")
  }

  // check if verified 
  if (!user.isVerified) {
    throw new ApiError(403, "Please verify your account through the link sent to your inbox.", "EMAIL_NOT_VERIFIED")
  }


  // generate tokens
  const payload = {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    permissions: user.permissions as Permission[],
  }

  const accessToken = generateAccessToken(payload)
  const refreshToken = generateRefreshToken({id: payload.id})

  // save refresh token to db
  await prisma.user.update({
    where: { id: user.id },
    data: { refreshTokens: { push: refreshToken } },
  })

  return { accessToken, refreshToken, user: payload }
}



// ─── Refresh Token ────────────────────────────────────────────────────────────
export const refreshTokenService = async (token: string): Promise<TokenResult> => {
  // this is esentially, to get a new accessToken and also refresh existing refreshToken(extends 30d expiry on it, so active users never get logged out)

  if (!token) {
    throw new ApiError(401, "No refresh token provided")
  }

  // verify token is correct
   let decoded : IUserAuth;
  try {
   decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET as string) as IUserAuth
  }
  catch (err) {
    // TokenExpiredError, JsonWebTokenError, etc. > all mean "this refresh token is no longer valid"
    throw new ApiError(401, "Invalid or expired refresh token")
  }

  if (typeof decoded.id !== "string") throw new ApiError(401, "Invalid refresh token")

  // Serialize rotations for this user across all backend instances. A second request
  // with the same token receives the first request's replacement during the grace window.
  const session = await prisma.$transaction(async (tx) => {
    const existing = await lockSessionUser(tx, decoded.id)
    if (!existing || existing.isBanned) return null

    if (!existing.refreshTokens.includes(token)) {
      const replacement = findRecentRefreshSuccessor(existing.refreshTokens, token, existing.id)
      return replacement ? { user: existing, refreshToken: replacement } : null
    }

    const replacement = generateRefreshToken({ id: existing.id }, token)
    const user = await tx.user.update({
      where: { id: existing.id },
      data: { refreshTokens: [...existing.refreshTokens.filter((t) => t !== token), replacement] },
    })
    return { user, refreshToken: replacement }
  }, { isolationLevel: "ReadCommitted" })

  if (!session) throw new ApiError(401, "Invalid refresh token")
  const { user, refreshToken: newRefreshToken } = session


   const payload = {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    permissions: user.permissions as Permission[],
  }

   const newAccessToken = generateAccessToken(payload)


  return { accessToken: newAccessToken, refreshToken: newRefreshToken, user: payload }
}


// ─── Logout ───────────────────────────────────────────────────────────────────
export const logoutService = async (token: string): Promise<MessageResult> => {
  if (!token) return { message: "Logged out successfully" }
  let userId: string
  try {
    const claims = jwt.verify(token, process.env.JWT_REFRESH_SECRET as string, { ignoreExpiration: true })
    if (typeof claims !== "object" || typeof claims.id !== "string") return { message: "Logged out successfully" }
    userId = claims.id
  } catch {
    return { message: "Logged out successfully" }
  }

  await prisma.$transaction(async (tx) => {
    const user = await lockSessionUser(tx, userId)
    if (!user) return
    // Logout can arrive just after a concurrent refresh has replaced the cookie.
    const replacement = findRecentRefreshSuccessor(user.refreshTokens, token, userId)
    const remaining = user.refreshTokens.filter((t) => t !== token && t !== replacement)
    if (remaining.length !== user.refreshTokens.length) {
      await tx.user.update({ where: { id: userId }, data: { refreshTokens: remaining } })
    }
  }, { isolationLevel: "ReadCommitted" })

  return { message: "Logged out successfully" }
}


// ─── Forgot Password ──────────────────────────────────────────────────────────
export const forgotPasswordService = async (email: string): Promise<MessageResult> => {
  const user = await prisma.user.findUnique({ where: { email } })

  // don't reveal if email exists or not
  if (!user) {
    return { message: "If that email exists, a reset link has been sent" }
  }

  const resetToken = crypto.randomBytes(32).toString("hex")
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordResetToken: resetToken,
      passwordResetExpires: new Date(Date.now() + 1 * 60 * 60 * 1000), // 1 hour
    },
  })

  // Build the frontend URL safely so CLIENT_URL's trailing slash cannot break the route.
  const resetUrl = buildFrontendUrl("/reset-password", { token: resetToken })
  await sendEmail({
    to: email,
    subject: "Reset your Nexus password",
    html: `
      <h1>Password Reset</h1>
      <p>Click the link below to reset your password.</p>
      <a href="${resetUrl}">Reset Password</a>
      <p>This link expires in 1 hour.</p>
      <p>If you did not request this, ignore this email.</p>
    `,
  })
  return { message: "If that email exists, a reset link has been sent" }
}


// ─── Reset Password ───────────────────────────────────────────────────────────
export const resetPasswordService = async (token: string, password: string): Promise<MessageResult> => {
  const user = await prisma.user.findFirst({
    where: {
      passwordResetToken: token,
      passwordResetExpires: { gt: new Date() },    //find user where password reset expires after current date
    },
  })

  if (!user) {
    throw new ApiError(400, "Invalid or expired reset token")
  }

  // Hash new password (replaces Mongoose UserSchema.pre("save") hook)
  const salt = await bcrypt.genSalt(10)
  const hashedPassword = await bcrypt.hash(password, salt)

  await prisma.user.update({
    where: { id: user.id },
    data: {
      password: hashedPassword,
      passwordResetToken: null,
      passwordResetExpires: null,
      // invalidate all sessions on password reset
      refreshTokens: [],
    },
  })

  return { message: "Password reset successfully. Please login again." }
}
