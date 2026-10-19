# ============================================
# MinMart Backend — Production Dockerfile
# Multi-stage build with NestJS
# ============================================

# ── Stage 1: All dependencies (for build) ──────
FROM node:20-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
# bcrypt needs build tools on alpine
RUN apk add --no-cache python3 make g++ && \
    npm ci

# ── Stage 2: Build ─────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

# ── Stage 3: Production dependencies only ──────
FROM node:20-alpine AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN apk add --no-cache python3 make g++ && \
    npm ci --omit=dev && \
    apk del python3 make g++

# ── Stage 4: Production Runtime ────────────────
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Non-root user for security
RUN addgroup --system --gid 1001 nestjs && \
    adduser --system --uid 1001 nestjs

# bcrypt needs libstdc++ at runtime
RUN apk add --no-cache libstdc++ curl

# Production deps only (no devDependencies)
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./

# Create uploads directory with correct permissions
RUN mkdir -p uploads && chown nestjs:nestjs uploads

USER nestjs

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/api/v1/health || exit 1

CMD ["node", "dist/main.js"]
