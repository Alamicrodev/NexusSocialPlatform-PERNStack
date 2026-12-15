import { Prisma, ReportStatus, ReportType } from "@prisma/client"
import prisma from "../../config/prisma"
import { sendNotification } from "../../utils/sendNotification"
import ApiError from "../../utils/apiError"
import { CreateReportInput, UpdateReportStatusInput } from "./reports.validation"

interface MessageResult {
  message: string
}

// Reusable Prisma include (replaces Mongoose REPORT_POPULATE)
export const REPORT_INCLUDE = {
  reporter: { select: { id: true, username: true, profilePicture: true } },
  post: { select: { id: true, text: true, media: true } },
  comment: { select: { id: true, text: true, postId: true } },
  account: { select: { id: true, username: true, profilePicture: true } },
  blog: { select: { id: true, title: true, slug: true, coverImage: true, authorId: true, status: true } },
  reviewedBy: { select: { id: true, username: true } },
} satisfies Prisma.ReportInclude

// Preserve the API field names consumed by the frontend and the original
// Mongoose response shape, while the Prisma relations expose foreign keys as
// `postId` and `authorId`.
const normalizeReport = <T extends { comment?: any; blog?: any }>(report: T) => ({
  ...report,
  ...(report.comment
    ? { comment: { ...report.comment, post: report.comment.postId } }
    : {}),
  ...(report.blog
    ? { blog: { ...report.blog, author: report.blog.authorId } }
    : {}),
})

// ─── Create report ────────────────────────────────────────────────────────────
export const createReportService = async (userId: string, data: CreateReportInput) => {
  const targetFieldMap: Record<ReportType, string> = {
    post: "postId",
    comment: "commentId",
    account: "accountId",
    blog: "blogId",
  }

  const targetId = data[data.type]
  const targetField = targetFieldMap[data.type as ReportType]

  const existing = await prisma.report.findFirst({
    where: {
      reporterId: userId,
      type: data.type as ReportType,
      [targetField]: targetId,
      status: "pending",
    },
  })

  if (existing) {
    throw new ApiError(
      409,
      `You already have a pending report/request for this ${data.type}, please wait until it is resolved.`
    )
  }

  if (data.type === "blog") {
    const blog = await prisma.blog.findUnique({ where: { id: data.blog } })
    if (!blog) throw new ApiError(404, "Blog not found")

    if (blog.authorId === userId) {
      const archivedByStaff =
        blog.status === "archived" && !!blog.archivedById && blog.archivedById !== userId
      if (!archivedByStaff || !data.reason.startsWith("[REPUBLISH REQUEST]")) {
        throw new ApiError(400, "You can only request a review for a post a moderator archived")
      }
    }
  }

  const report = await prisma.report.create({
    data: {
      reporterId: userId,
      type: data.type as ReportType,
      postId: data.post || null,
      commentId: data.comment || null,
      accountId: data.account || null,
      blogId: data.blog || null,
      reason: data.reason,
    },
  })

  return { report }
}

// ─── Get Reports Submitted by a user ──────────────────────────────────────────
export const getMyReportsService = async (userId: string, page: number, limit: number) => {
  const where: Prisma.ReportWhereInput = { reporterId: userId }

  const [reports, total] = await Promise.all([
    prisma.report.findMany({
      where,
      include: REPORT_INCLUDE,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.report.count({ where }),
  ])

  return { reports: reports.map(normalizeReport), total, page, limit }
}

// ─── Get all reports (admin) ──────────────────────────────────────────────────
export const getReportsService = async (
  status: string | undefined,
  type: string | undefined,
  page: number,
  limit: number
) => {
  const where: Prisma.ReportWhereInput = {}
  if (status) where.status = status as ReportStatus
  if (type) where.type = type as ReportType

  const [reports, total] = await Promise.all([
    prisma.report.findMany({
      where,
      include: REPORT_INCLUDE,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.report.count({ where }),
  ])

  return { reports: reports.map(normalizeReport), total, page, limit }
}

// ─── Get single report ────────────────────────────────────────────────────────
export const getReportService = async (
  reportId: string,
  userId: string,
  userRole: string
) => {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: REPORT_INCLUDE,
  })

  if (!report) throw new ApiError(404, "Report not found")

  const isModOrAdmin = userRole === "moderator" || userRole === "admin"
  const isReporter = report.reporterId === userId

  if (!isModOrAdmin && !isReporter) {
    throw new ApiError(403, "Not authorized to view this report")
  }

  return { report: normalizeReport(report) }
}

// ─── Update report status (admin) ─────────────────────────────────────────────
export const updateReportStatusService = async (
  reportId: string,
  adminId: string,
  data: UpdateReportStatusInput
) => {
  const existing = await prisma.report.findUnique({ where: { id: reportId } })
  if (!existing) throw new ApiError(404, "Report not found")

  const report = await prisma.report.update({
    where: { id: reportId },
    data: {
      status: data.status as ReportStatus,
      reviewedById: adminId,
      ...(data.adminMsg ? { adminMsg: data.adminMsg } : {}),
    },
    include: REPORT_INCLUDE,
  })

  if (data.status === "resolved" || data.status === "dismissed") {
    if (report.reporterId) {
      await sendNotification({
        recipientId: report.reporterId,
        type: "report_reviewed",
        reportId: report.id,
        emailSubject: "Your report has been reviewed",
        emailHtml: `
          <h1>Report Update</h1>
          <p>You reported ${report.type === "account" ? "an" : "a"} ${report.type} on Nexus on ${new Date(report.createdAt).toLocaleString()}. </p>  
          <p>Your report status has been updated and is ${data.status}.</p>
          ${data.adminMsg ? `<p>Admin Comment: ${data.adminMsg}</p>` : "none"}
        `,
      })
    }
  }

  return { report: normalizeReport(report) }
}

// ─── Delete report (admin) ────────────────────────────────────────────────────
export const deleteReportService = async (reportId: string): Promise<MessageResult> => {
  const report = await prisma.report.findUnique({ where: { id: reportId } })
  if (!report) throw new ApiError(404, "Report not found")

  await prisma.report.delete({ where: { id: reportId } })

  return { message: "Report deleted" }
}
