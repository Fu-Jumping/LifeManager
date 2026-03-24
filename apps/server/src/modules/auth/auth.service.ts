import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import jwt, { type JwtHeader, type JwtPayload } from 'jsonwebtoken';
import jwksClient, { type JwksClient } from 'jwks-rsa';
import { APP_ENVIRONMENT, type AppEnvironment } from '../../common/environment/environment';
import type { AuthContext } from './auth.types';

const normalizeScopes = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      typeof item === 'string' && item.trim().length > 0 ? [item.trim()] : [],
    );
  }

  if (typeof value === 'string') {
    return value
      .split(/\s+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
};

@Injectable()
export class ManagedAuthService {
  private jwksClient: JwksClient | null = null;

  constructor(
    @Inject(APP_ENVIRONMENT)
    private readonly environment: AppEnvironment,
  ) {}

  async validateAccessToken(token: string): Promise<AuthContext> {
    const issuer = this.environment.auth.issuer;
    const audience = this.environment.auth.audience;
    const jwksUrl = this.environment.auth.jwksUrl;

    if (!issuer || !audience || !jwksUrl) {
      throw new ServiceUnavailableException('Managed auth is not configured');
    }

    const trimmedToken = token.trim();
    if (!trimmedToken) {
      throw new UnauthorizedException('Bearer token is required');
    }

    try {
      const decoded = jwt.decode(trimmedToken, {
        complete: true,
      });
      const keyId =
        decoded &&
        typeof decoded === 'object' &&
        'header' in decoded &&
        (decoded.header as JwtHeader).kid
          ? (decoded.header as JwtHeader).kid
          : null;

      if (!keyId) {
        throw new UnauthorizedException('Token key id is required');
      }

      this.jwksClient ??= jwksClient({
        jwksUri: jwksUrl,
        cache: true,
        cacheMaxAge: 5 * 60 * 1000,
      });

      const signingKey = await this.jwksClient.getSigningKey(keyId);
      const publicKey = signingKey.getPublicKey();

      const payload = await new Promise<JwtPayload>((resolve, reject) => {
        jwt.verify(
          trimmedToken,
          publicKey,
          {
            algorithms: ['RS256'],
            issuer,
            audience,
          },
          (error, verified) => {
            if (error) {
              reject(error);
              return;
            }

            if (!verified || typeof verified === 'string') {
              reject(new UnauthorizedException('Invalid access token payload'));
              return;
            }

            resolve(verified);
          },
        );
      });

      if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
        throw new UnauthorizedException('Token subject is required');
      }

      return {
        issuer,
        subject: payload.sub,
        audience,
        scope: normalizeScopes(payload.scope ?? payload.scp),
        token: trimmedToken,
      };
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }

      throw new UnauthorizedException('Invalid access token');
    }
  }
}
