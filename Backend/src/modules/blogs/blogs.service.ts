import { Prisma, BlogStatus } from "@prisma/client"
import prisma from "../../config/prisma"
import ApiError from "../../utils/apiError"
import { uploadToCloudinary, deleteFromCloudinary } from "../../middleware/upload.middleware"
import { getMediaType } from "../../utils/getMediaType"
import { CreateBlogInput, UpdateBlogInput } from "./blogs.validation"
import { IMedia } from "../../types/models.types"
import { SendNotificationParams, sendNotification } from "../../utils/sendNotification"
import { sanitizeBlogContent } from "../../utils/sanitizeBlogContent"

interface MessageResult {
  message: string
}

// ─── Helpers (replaces Mongoose BlogSchema.pre("save") hooks) ─────────────────
const slugify = (title: string) =>
  title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")

const calculateReadTime = (content: string): number => {
  const text = content.replace(/<[^>]*>/g, " ")
  const words = text.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / 200)) // ~200 wpm
}

// ─── Create blog ──────────────────────────────────────────────────────────────
export const createBlogService = async (
  userId: string,
  data: CreateBlogInput,
  file?: Express.Multer.File
) => {
  const slug = slugify(data.title) || `post-${Date.now().toString(36)}`

  const existingSlug = await prisma.blog.findUnique({ where: { slug } })
  if (existingSlug) throw new ApiError(409, "A blog with this title already exists")

  if (file && !file.mimetype.startsWith("image/")) {
    throw new ApiError(400, "Cover image must be an image")
  }

  let coverImage: IMedia | undefined = undefined
  if (file) {
    const { url, publicId } = await uploadToCloudinary(file, "nexus/blogs")
    coverImage = {
      url,
      publicId,
      type: getMediaType(file.mimetype),
      originalName: file.originalname,
    }
  }

  const content = sanitizeBlogContent(data.content)
  const status: BlogStatus = (data.status as BlogStatus) || "draft"

  // Replicates BlogSchema.pre("save"): set publishedAt & readTime when published
  const publishedAt = status === "published" ? new Date() : null
  const readTime = status === "published" ? calculateReadTime(content) : 1

  const blog = await prisma.blog.create({
    data: {
      title: data.title,
      slug,
      content,
      excerpt: data.excerpt,
      tags: data.tags || [],
      status,
      readTime,
      publishedAt,
      coverImage: coverImage ? (coverImage as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
      authorId: userId,
    },
  })

  return { blog }
}

// ─── Upload blog media ────────────────────────────────────────────────────────
export const uploadBlogMediaService = async (
  file: Express.Multer.File
): Promise<{ url: string; type: IMedia["type"] }> => {
  const { url } = await uploadToCloudinary(file, "nexus/blogs/content")
  const type = getMediaType(file.mimetype)

  if (type === "document") {
    throw new ApiError(400, "Documents cannot be embedded in blog content")
  }

  return { url, type }
}

// ─── Get all published blogs (public) ─────────────────────────────────────────
export const getBlogsService = async (
  page: number,
  limit: number,
  tag?: string,
  author?: string,
  search?: string
) => {
  const where: Prisma.BlogWhereInput = { status: "published" }

  if (tag) {
    where.tags = { has: tag }
  }

  if (author) {
    const authorUser = await prisma.user.findUnique({
      where: { username: author },
      select: { id: true },
    })
    if (!authorUser) throw new ApiError(404, "Author not found")
    where.authorId = authorUser.id
  }

  if (search) {
    where.OR = [
      { title: { contains: search, mode: "insensitive" } },
      { excerpt: { contains: search, mode: "insensitive" } },
    ]
  }

  const [blogs, total] = await Promise.all([
    prisma.blog.findMany({
      where,
      select: {
        id: true,
        title: true,
        slug: true,
        excerpt: true,
        coverImage: true,
        tags: true,
        status: true,
        readTime: true,
        publishedAt: true,
        createdAt: true,
        updatedAt: true,
        authorId: true,
        author: { select: { id: true, username: true, profilePicture: true } },
      },
      orderBy: { publishedAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.blog.count({ where }),
  ])

  return { blogs, total, page, limit }
}

// ─── Get blog post by slug (public) ───────────────────────────────────────────
export const getBlogBySlugService = async (slug: string) => {
  const blog = await prisma.blog.findFirst({
    where: { slug, status: "published" },
    include: {
      author: { select: { id: true, username: true, profilePicture: true, bio: true } },
    },
  })

  if (!blog) throw new ApiError(404, "Blog not found")

  return { blog }
}

// ─── Get author's blogs (author sees all including drafts) ────────────────────
export const getAuthorBlogsService = async (
  userId: string,
  page: number,
  limit: number,
  status?: "draft" | "published" | "archived"
) => {
  const where: Prisma.BlogWhereInput = {
    authorId: userId,
    ...(status ? { status } : {}),
  }

  const [blogs, total] = await Promise.all([
    prisma.blog.findMany({
      where,
      select: {
        id: true,
        title: true,
        slug: true,
        excerpt: true,
        coverImage: true,
        tags: true,
        status: true,
        readTime: true,
        publishedAt: true,
        archivedById: true,
        archiveReason: true,
        createdAt: true,
        updatedAt: true,
        authorId: true,
        author: { select: { id: true, username: true, profilePicture: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.blog.count({ where }),
  ])

  // The frontend contract calls the Prisma archivedById field `archivedBy`.
  const formattedBlogs = blogs.map((blog) => ({
    ...blog,
    archivedBy: blog.archivedById ?? undefined,
  }))

  return { blogs: formattedBlogs, total, page, limit }
}

// ─── Update blog ──────────────────────────────────────────────────────────────
export const updateBlogService = async (
  blogId: string,
  userId: string,
  data: UpdateBlogInput,
  file?: Express.Multer.File
) => {
  const existing = await prisma.blog.findUnique({ where: { id: blogId } })
  if (!existing) throw new ApiError(404, "Blog not found")

  if (existing.authorId !== userId) {
    throw new ApiError(403, "You are not authorized to update this blog")
  }

  if (data.status && existing.status === "archived") {
    throw new ApiError(400, "Use the restore action to republish an archived post")
  }

  if (file && !file.mimetype.startsWith("image/")) {
    throw new ApiError(400, "Cover image must be an image")
  }

  let coverImage = existing.coverImage
  if (file) {
    const existingCover = existing.coverImage as unknown as IMedia | null
    if (existingCover?.publicId) {
      await deleteFromCloudinary(existingCover.publicId)
    }
    const { url, publicId } = await uploadToCloudinary(file, "nexus/blogs")
    coverImage = {
      url,
      publicId,
      type: getMediaType(file.mimetype),
      originalName: file.originalname,
    } as unknown as Prisma.JsonValue
  }

  const newContent = data.content !== undefined ? sanitizeBlogContent(data.content) : existing.content
  const newTitle = data.title !== undefined ? data.title : existing.title
  const newSlug = data.title !== undefined ? slugify(data.title) || existing.slug : existing.slug

  const isPublishingNow =
    data.status === "published" && existing.status !== "published" && !existing.publishedAt

  const blog = await prisma.blog.update({
    where: { id: blogId },
    data: {
      title: newTitle,
      slug: newSlug,
      content: newContent,
      ...(data.excerpt !== undefined ? { excerpt: data.excerpt } : {}),
      ...(data.tags !== undefined ? { tags: data.tags } : {}),
      ...(data.status !== undefined ? { status: data.status as BlogStatus } : {}),
      ...(isPublishingNow
        ? { publishedAt: new Date(), readTime: calculateReadTime(newContent) }
        : {}),
      coverImage: coverImage ? (coverImage as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  })

  return { blog }
}

// ─── Get blog for edit ────────────────────────────────────────────────────────
export const getBlogForEditService = async (userId: string, role: string, blogId: string) => {
  const blog = await prisma.blog.findUnique({
    where: { id: blogId },
    include: { author: { select: { id: true, username: true, profilePicture: true } } },
  })
  if (!blog) throw new ApiError(404, "Blog not found")

  const isOwner = blog.authorId === userId
  const isStaff = ["admin", "moderator"].includes(role)

  if (!isOwner && !isStaff) throw new ApiError(403, "Not authorized")

  return {
    blog: {
      ...blog,
      archivedBy: blog.archivedById ?? undefined,
    },
  }
}

// ─── Archive blog ─────────────────────────────────────────────────────────────
export const archiveBlogService = async (
  blogId: string,
  userId: string,
  userRole: string,
  reason?: string
) => {
  const existing = await prisma.blog.findUnique({ where: { id: blogId } })
  if (!existing) throw new ApiError(404, "Blog not found")

  const isAuthor = existing.authorId === userId
  const isModOrAdmin = userRole === "moderator" || userRole === "admin"

  if (!isAuthor && !isModOrAdmin) {
    throw new ApiError(403, "You are not authorized to archive this blog")
  }

  if (existing.status === "archived") {
    throw new ApiError(400, "Blog is already archived")
  }

  const blog = await prisma.blog.update({
    where: { id: blogId },
    data: {
      status: "archived",
      archivedById: userId,
      archiveReason: reason ?? null,
    },
  })

  if (!isAuthor && isModOrAdmin) {
    await sendNotification({
      recipientId: blog.authorId,
      type: "archive_blog",
      blogSlug: blog.slug,
      reason,
      emailSubject: "Nexus: Your blog post was archived",
      emailHtml: `
        <h1>Content Review</h1>
        <p>Your blog post "${blog.title}" has been archived. Please makes necessary changes, and republish.</p>
        <p>Reason: ${reason} </p>
      `,
    })
  }

  return { blog }
}

// ─── Republish blog (afterArchive) ────────────────────────────────────────────
export const republishBlogService = async (userId: string, role: string, blogId: string) => {
  const blog = await prisma.blog.findUnique({ where: { id: blogId } })
  if (!blog) throw new ApiError(404, "Blog not found")
  if (blog.status !== "archived") throw new ApiError(400, "Only archived blogs can be restored")

  const isStaff = role === "admin" || role === "moderator"
  const isOwner = blog.authorId === userId
  const archivedByStaff = !!blog.archivedById && blog.archivedById !== blog.authorId

  if (!isStaff) {
    if (!isOwner) throw new ApiError(403, "Not authorized")
    if (archivedByStaff) {
      throw new ApiError(403, "This post was archived by a moderator and can only be restored by staff")
    }
  }

  await prisma.blog.update({
    where: { id: blogId },
    data: {
      status: "published",
      archivedById: null,
      archiveReason: null,
    },
  })

  return { message: "Blog restored" }
}

// ─── Delete blog ──────────────────────────────────────────────────────────────
export const deleteBlogService = async (
  blogId: string,
  userId: string,
  userRole: string,
  reason?: string
): Promise<MessageResult> => {
  const blog = await prisma.blog.findUnique({ where: { id: blogId } })
  if (!blog) throw new ApiError(404, "Blog not found")

  const isAuthor = blog.authorId === userId
  const isAdmin = userRole === "admin"

  if (!isAuthor && !isAdmin) {
    throw new ApiError(403, "You are not authorized to delete this blog")
  }

  if (!isAuthor && isAdmin) {
    const sendNotificationParams: SendNotificationParams = {
      recipientId: blog.authorId,
      senderId: undefined,
      type: "delete_blog",
      blogSlug: blog.slug,
      reason,
      emailSubject: "Nexus: Your blog post was removed.",
      emailHtml: `<h1>Content Review</h1>
          <p>Your blog post "${blog.title}" was reviewed and has been removed for violating guidelines. </p>
          <p>Reason: ${reason} </p>`,
    }
    await sendNotification(sendNotificationParams)
  }

  const cover = blog.coverImage as unknown as IMedia | null
  if (cover?.publicId) {
    await deleteFromCloudinary(cover.publicId)
  }

  await prisma.blog.delete({ where: { id: blogId } })

  return { message: "Blog deleted successfully" }
}
