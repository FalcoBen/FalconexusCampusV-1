import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { Strategy } from 'passport-google-oauth20';
import type { Profile, VerifyCallback } from 'passport-google-oauth20';
import type { OAuthProfile } from '../interfaces/oauth-profile.interface.js';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
    constructor(config: ConfigService) {
        super({
            clientID: config.getOrThrow<string>('GOOGLE_CLIENT_ID'),
            clientSecret: config.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
            callbackURL: config.getOrThrow<string>('GOOGLE_CALLBACK_URL'),
            scope: ['email', 'profile'],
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

        const username = profile.displayName || profile.name?.givenName || `google_${profile.id}`;

        return {
            provider: 'google',
            providerId: String(profile.id),
            username,
            email: email.toLowerCase(),
            avatarUrl: profile.photos?.[0]?.value ?? null,
        };
    }
}