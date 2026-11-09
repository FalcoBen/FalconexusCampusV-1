import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { Strategy } from 'passport-oauth2';

@Injectable()
export class IntraStrategy extends PassportStrategy(Strategy, 'intra42') {
  constructor(config: ConfigService) {
    super({
      authorizationURL: 'https://api.intra.42.fr/oauth/authorize',
      tokenURL: 'https://api.intra.42.fr/oauth/token',
      clientID: config.getOrThrow('INTR42_CLIENT_ID'),
      clientSecret: config.getOrThrow('INTR42_CLIENT_SECRET'),
      callbackURL: config.getOrThrow('INTR42_CALLBACK_URL'),
      scope: ['public'],
    });
  }

  async validate(accessToken: string) {
    const res = await fetch('https://api.intra.42.fr/v2/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error('Failed to fetch 42 profile');
    const me: {
      id: number;
      email: string;
      login: string;
      image?: {
        link?: string | null;
        versions?: {
          large?: string | null;
          medium?: string | null;
          small?: string | null;
          micro?: string | null;
        };
      };
    } = await res.json();

    return {
      provider: 'intra42',
      providerId: String(me.id),
      // Same normalization as the google/github strategies and the DTOs.
      email: me.email.trim().toLowerCase(),
      username: me.login,
      avatarUrl: me.image?.versions?.micro ?? me.image?.link ?? null,
    };
  }
}
