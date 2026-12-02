const jsonResponse = (description: string, schemaRef = '#/components/schemas/ApiEnvelope') => ({
  description,
  content: { 'application/json': { schema: { $ref: schemaRef } } },
});

const jsonBody = (schemaRef: string) => ({
  required: true,
  content: { 'application/json': { schema: { $ref: schemaRef } } },
});

const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'AgentSphere Core API',
    version: '1.0.0',
    description:
      'Multi-Tenant AI Agent, Knowledge & Workflow Automation SaaS Platform REST API',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
      tenantHeader: { type: 'apiKey', in: 'header', name: 'X-Organization-Id' },
    },
    schemas: {
      ApiEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          data: { nullable: true },
          meta: {
            type: 'object',
            properties: {
              page: { type: 'integer' },
              limit: { type: 'integer' },
              total: { type: 'integer' },
            },
          },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
            },
          },
          correlationId: { type: 'string' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 1 },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['email', 'password', 'fullName', 'organizationName'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          fullName: { type: 'string' },
          organizationName: { type: 'string' },
        },
      },
      AgentCreateRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          modelName: { type: 'string', default: 'mock-gpt-4o-mini' },
          systemInstructions: { type: 'string' },
          temperature: { type: 'number', minimum: 0, maximum: 2 },
          maxTokens: { type: 'integer', minimum: 64, maximum: 32768 },
          allowedToolIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
          knowledgeSourceIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        },
      },
      ToolRegisterRequest: {
        type: 'object',
        required: ['name', 'description'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          endpointUrl: { type: 'string', format: 'uri' },
          httpMethod: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
          riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
          approvalPolicy: { type: 'string', enum: ['NEVER', 'ALWAYS', 'ON_HIGH_RISK'] },
          allowedDomains: { type: 'array', items: { type: 'string' } },
          inputSchema: { type: 'object' },
        },
      },
      ExecutionTriggerRequest: {
        type: 'object',
        required: ['agentId', 'prompt'],
        properties: {
          agentId: { type: 'string', format: 'uuid' },
          prompt: { type: 'string' },
          variables: { type: 'object' },
          idempotencyKey: { type: 'string' },
        },
      },
      ApprovalDecisionRequest: {
        type: 'object',
        properties: {
          comment: { type: 'string', maxLength: 1000 },
        },
      },
      KnowledgeSearchRequest: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          knowledgeSourceIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
          topK: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
          similarityThreshold: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
      ProviderCreateRequest: {
        type: 'object',
        required: ['name', 'providerType', 'defaultModel'],
        properties: {
          name: { type: 'string' },
          providerType: { type: 'string', enum: ['MOCK', 'OPENAI', 'ANTHROPIC', 'GEMINI', 'OPENAI_COMPATIBLE'] },
          defaultModel: { type: 'string' },
          apiKey: { type: 'string' },
          timeoutMs: { type: 'integer' },
          maxRetries: { type: 'integer' },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/auth/register': {
      post: {
        summary: 'Register user and initial organization',
        security: [],
        requestBody: jsonBody('#/components/schemas/RegisterRequest'),
        responses: { '201': jsonResponse('Registered'), '409': jsonResponse('Email exists') },
      },
    },
    '/auth/login': {
      post: {
        summary: 'Authenticate user and issue JWT + refresh token',
        security: [],
        requestBody: jsonBody('#/components/schemas/LoginRequest'),
        responses: { '200': jsonResponse('Authenticated'), '401': jsonResponse('Invalid credentials') },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate refresh token',
        security: [],
        responses: { '200': jsonResponse('Tokens rotated'), '401': jsonResponse('Invalid or reused token') },
      },
    },
    '/auth/logout': { post: { summary: 'Revoke refresh token session', responses: { '200': jsonResponse('Logged out') } } },
    '/auth/me': { get: { summary: 'Current authenticated profile and active tenant', responses: { '200': jsonResponse('User profile') } } },
    '/organizations': {
      get: { summary: 'List organizations', responses: { '200': jsonResponse('Organization list') } },
      post: { summary: 'Create organization', responses: { '201': jsonResponse('Organization created') } },
    },
    '/organizations/api-keys': {
      get: { summary: 'List scoped API keys', responses: { '200': jsonResponse('API keys') } },
      post: { summary: 'Create scoped API key', responses: { '201': jsonResponse('API key created') } },
    },
    '/members': { get: { summary: 'List organization members and invitations', responses: { '200': jsonResponse('Members & invitations') } } },
    '/agents': {
      get: {
        summary: 'List agents (paginated)',
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer' } },
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': jsonResponse('Paginated agents') },
      },
      post: {
        summary: 'Create agent',
        requestBody: jsonBody('#/components/schemas/AgentCreateRequest'),
        responses: { '201': jsonResponse('Agent created'), '403': jsonResponse('Forbidden') },
      },
    },
    '/agents/{id}/publish': {
      post: { summary: 'Publish agent version', parameters: [idParam], responses: { '200': jsonResponse('Published') } },
    },
    '/prompts': {
      get: { summary: 'List prompts', responses: { '200': jsonResponse('Prompt list') } },
      post: { summary: 'Create prompt', responses: { '201': jsonResponse('Prompt created') } },
    },
    '/tools': {
      get: { summary: 'List registered tools', responses: { '200': jsonResponse('Tools list') } },
      post: {
        summary: 'Register safe external tool',
        requestBody: jsonBody('#/components/schemas/ToolRegisterRequest'),
        responses: { '201': jsonResponse('Tool registered'), '403': jsonResponse('SSRF or domain blocked') },
      },
    },
    '/knowledge/documents': {
      get: { summary: 'List documents', responses: { '200': jsonResponse('Document list') } },
      post: { summary: 'Upload and index document', responses: { '201': jsonResponse('Document indexed') } },
    },
    '/knowledge/search': {
      post: {
        summary: 'Tenant-isolated semantic vector retrieval',
        requestBody: jsonBody('#/components/schemas/KnowledgeSearchRequest'),
        responses: { '200': jsonResponse('Search matches') },
      },
    },
    '/workflows': {
      get: { summary: 'List visual workflows', responses: { '200': jsonResponse('Workflow list') } },
      post: { summary: 'Create workflow', responses: { '201': jsonResponse('Workflow created') } },
    },
    '/executions': {
      get: { summary: 'List executions (paginated)', responses: { '200': jsonResponse('Paginated executions') } },
      post: {
        summary: 'Trigger bounded agent execution',
        requestBody: jsonBody('#/components/schemas/ExecutionTriggerRequest'),
        responses: { '201': jsonResponse('Execution started'), '429': jsonResponse('Quota exceeded') },
      },
    },
    '/approvals': { get: { summary: 'List human approval requests', responses: { '200': jsonResponse('Approvals list') } } },
    '/approvals/{id}/approve': {
      post: {
        summary: 'Approve and safely resume paused execution',
        parameters: [idParam],
        requestBody: jsonBody('#/components/schemas/ApprovalDecisionRequest'),
        responses: { '200': jsonResponse('Approved'), '409': jsonResponse('Already decided') },
      },
    },
    '/approvals/{id}/reject': {
      post: {
        summary: 'Reject and cancel paused execution',
        parameters: [idParam],
        requestBody: jsonBody('#/components/schemas/ApprovalDecisionRequest'),
        responses: { '200': jsonResponse('Rejected'), '409': jsonResponse('Already decided') },
      },
    },
    '/providers': {
      get: { summary: 'List AI providers', responses: { '200': jsonResponse('Provider list') } },
      post: {
        summary: 'Configure AI provider',
        requestBody: jsonBody('#/components/schemas/ProviderCreateRequest'),
        responses: { '201': jsonResponse('Provider saved') },
      },
    },
    '/usage/summary': { get: { summary: 'Dashboard KPIs, trends, and provider health', responses: { '200': jsonResponse('Usage summary') } } },
    '/usage/evaluations': {
      get: { summary: 'List evaluation datasets', responses: { '200': jsonResponse('Datasets') } },
      post: { summary: 'Create evaluation dataset', responses: { '201': jsonResponse('Dataset created') } },
    },
    '/billing/subscription': { get: { summary: 'Current subscription, quotas, and billing events', responses: { '200': jsonResponse('Subscription & limits') } } },
    '/audit': { get: { summary: 'List tenant audit logs', responses: { '200': jsonResponse('Paginated audit logs') } } },
    '/admin/overview': { get: { summary: 'Platform administrator overview', responses: { '200': jsonResponse('Platform overview') } } },
  },
};
