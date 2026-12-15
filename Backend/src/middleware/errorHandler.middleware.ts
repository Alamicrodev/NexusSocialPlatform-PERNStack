import { Request, Response, NextFunction } from "express"
import { StatusCodes } from "http-status-codes"
import ApiError from "../utils/apiError"
import multer from "multer"

import { Prisma } from "@prisma/client"

const errorHandlerMiddleware = (
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
   //incase of multer errors (while uploading file)
   if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        statusCode: 400,
        message: 'File is too large. Please upload a smaller file.',
      })
    }
    // handle other multer error codes if relevant, e.g. LIMIT_UNEXPECTED_FILE
    return res.status(400).json({ statusCode: 400, message: err.message })
  }


  // if it's our own ApiError, use its statusCode and message
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      statusCode: err.statusCode,
      message: err.message,
      code: err.code
    })
  }

  // Prisma validation error (replaces Mongoose ValidationError)
  if (err instanceof Prisma.PrismaClientValidationError) {
    return res.status(StatusCodes.BAD_REQUEST).json({
      statusCode: StatusCodes.BAD_REQUEST,
      message: "Invalid database query or payload",
    })
  }

  // Prisma known request errors (replaces MongoDB 11000 & Mongoose CastError)
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return res.status(StatusCodes.CONFLICT).json({
        statusCode: StatusCodes.CONFLICT,
        message: "Duplicate value entered for a unique field",
      })
    }
    if (err.code === "P2025") {
      return res.status(StatusCodes.NOT_FOUND).json({
        statusCode: StatusCodes.NOT_FOUND,
        message: "Requested record not found",
      })
    }
  }

  // if it's a JWT error
  if (err.name === "JsonWebTokenError") {
    return res.status(StatusCodes.UNAUTHORIZED).json({
      statusCode: StatusCodes.UNAUTHORIZED,
      message: "Invalid token",
    })
  }

  if (err.name === "TokenExpiredError") {
    return res.status(StatusCodes.UNAUTHORIZED).json({
      statusCode: StatusCodes.UNAUTHORIZED,
      message: "Token expired",
    })
  }

  // anything else is an unexpected server error
  console.error(err)
  return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
    statusCode: StatusCodes.INTERNAL_SERVER_ERROR,
    message: "Something went wrong, please try again later",
  })
}


export default errorHandlerMiddleware