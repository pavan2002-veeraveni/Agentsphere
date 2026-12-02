import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { openApiSpec } from './config/openapi';
import { correlationMiddleware } from './middleware/correlation';
import { errorHandler } from './middleware/error-handler';
import apiV1Router from './routes';
import { sendError, sendSuccess } from './utils/response';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '12mb' }));
  app.use(correlationMiddleware);

  app.get('/health', (_req, res) => {
    sendSuccess(res, { status: 'ok', service: 'agentsphere-backend' });
  });

  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/api/v1', apiV1Router);

  app.use((_req, res) => {
    sendError(res, 404, 'ROUTE_NOT_FOUND', 'Endpoint not found');
  });

  app.use(errorHandler);
  return app;
}
