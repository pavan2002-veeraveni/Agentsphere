import { Router } from 'express';
import adminRoutes from '../modules/admin/admin.routes';
import agentsRoutes from '../modules/agents/agents.routes';
import approvalsRoutes from '../modules/approvals/approvals.routes';
import auditRoutes from '../modules/audit/audit.routes';
import authRoutes from '../modules/auth/auth.routes';
import billingRoutes from '../modules/billing/billing.routes';
import executionsRoutes from '../modules/executions/executions.routes';
import knowledgeRoutes from '../modules/knowledge/knowledge.routes';
import promptsRoutes from '../modules/prompts/prompts.routes';
import providersRoutes from '../modules/providers/providers.routes';
import tenantsRoutes from '../modules/tenants/tenants.routes';
import toolsRoutes from '../modules/tools/tools.routes';
import usageRoutes from '../modules/usage/usage.routes';
import usersRoutes from '../modules/users/users.routes';
import workflowsRoutes from '../modules/workflows/workflows.routes';

const apiV1Router = Router();

apiV1Router.use('/auth', authRoutes);
apiV1Router.use('/organizations', tenantsRoutes);
apiV1Router.use('/members', usersRoutes);
apiV1Router.use('/agents', agentsRoutes);
apiV1Router.use('/prompts', promptsRoutes);
apiV1Router.use('/tools', toolsRoutes);
apiV1Router.use('/knowledge', knowledgeRoutes);
apiV1Router.use('/workflows', workflowsRoutes);
apiV1Router.use('/executions', executionsRoutes);
apiV1Router.use('/approvals', approvalsRoutes);
apiV1Router.use('/providers', providersRoutes);
apiV1Router.use('/usage', usageRoutes);
apiV1Router.use('/billing', billingRoutes);
apiV1Router.use('/audit', auditRoutes);
apiV1Router.use('/admin', adminRoutes);

export default apiV1Router;
