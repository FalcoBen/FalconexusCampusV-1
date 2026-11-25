import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-google-oauth20';
import type { Profile, VerifyCallback } from 'passport-google-oauth20';
import type { OAuthProfile } from '../interfaces/oauth-profile.interface.js';
import { CookieStateStore } from './oauth-state.store.js';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor() {
    const clientID: string =  process.env.GOOGLE_CLIENT_ID!;
    const clientSecret: string =  process.env.GOOGLE_CLIENT_SECRET!;
    const callbackURL: string =  process.env.GOOGLE_CALLBACK_URL!;
    const scope: string[] = ['email', 'profile'];
    const store = new CookieStateStore();

    super({
      clientID,
      clientSecret,
      callbackURL,
      scope,
      store,
    });
  }

  validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
    _done: VerifyCallback,
  ): OAuthProfile {
    const emails = profile.emails ?? [];
    const email = emails[0]?.value;

    if (!email) {
      throw new Error('Google account must have an email address');
    }

    const username =
      profile.displayName || profile.name?.givenName || `google_${profile.id}`;

    return {
      provider: 'google',
      providerId: String(profile.id),
      username,
      email: email.toLowerCase(),
      avatarUrl: profile.photos?.[0]?.value ?? null,
      emailVerified: emails[0]?.verified === true,
    };
  }
}
