import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-oauth2';
import { CookieStateStore } from './oauth-state.store.js';
import { mirrorIntraAvatar } from './avatar.util.js';

@Injectable()
export class IntraStrategy extends PassportStrategy(Strategy, 'intra42') {
  constructor() {

    const authorizationURL: string =  'https: string//api.intra.42.fr/oauth/authorize';
    const tokenURL: string  = 'https: string//api.intra.42.fr/oauth/token';
    const clientID: string  = process.env.INTR42_CLIENT_ID!;
    const clientSecret: string  = process.env.INTR42_CLIENT_SECRET!;
    const callbackURL: string =  process.env.INTR42_CALLBACK_URL!;
    const   scope : string[] = ['public'];
    const store = new  CookieStateStore();
    super({
      authorizationURL,
      tokenURL,
      clientID, 
      clientSecret, 
      callbackURL,
      scope,
      store,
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

    const source = me.image?.versions?.medium ?? me.image?.link ?? null;
    const avatarUrl = source
      ? await mirrorIntraAvatar(
          source,
          accessToken,
          String(me.id),
          process.env.AVATAR_DIR!,
          process.env.AVATAR_PUBLIC_BASE!,
        )
      : null;

    return {
      provider: 'intra42',
      providerId: String(me.id),
      email: me.email.trim().toLowerCase(),
      username: me.login,
      avatarUrl,
      emailVerified: true,
    };
  }
}
