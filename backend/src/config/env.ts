import dotenv from 'dotenv';
dotenv.config();

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.BACKEND_PORT || 4000),
  corsOrigin: process.env.BACKEND_CORS_ORIGIN || 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL || 'postgresql://agentsphere:agentsphere@localhost:5432/agentsphere',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  queueMode: process.env.QUEUE_MODE || 'memory',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-in-production-32chars',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-in-production-32chars',
  jwtAccessTtl: process.env.JWT_ACCESS_TTL || '15m',
  jwtRefreshTtl: process.env.JWT_REFRESH_TTL || '7d',
  internalServiceToken: process.env.INTERNAL_SERVICE_TOKEN || 'dev-internal-service-token',
  aiServiceUrl: process.env.AI_SERVICE_URL || 'http://localhost:8000',
  toolAllowedDomains: (process.env.TOOL_ALLOWED_DOMAINS || 'httpbin.org,api.github.com')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  toolRequireHttps: process.env.TOOL_REQUIRE_HTTPS !== 'false',
  approvalTtlMinutes: Number(process.env.APPROVAL_TTL_MINUTES || 60),
};
