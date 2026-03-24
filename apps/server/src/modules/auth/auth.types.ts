import type { Request } from 'express';

export interface AuthContext {
  issuer: string;
  subject: string;
  audience: string;
  scope: string[];
  token: string;
}

export interface AuthenticatedRequest extends Request {
  authContext?: AuthContext;
}
